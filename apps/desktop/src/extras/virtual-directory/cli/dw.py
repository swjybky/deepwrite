#!/usr/bin/env python3
"""DeepWrite single-book file bridge. Requires only Python 3."""
import json
import os
from pathlib import Path
import sys
import time
import uuid

ROOT = Path(__file__).resolve().parent.parent
TASKS = ROOT / "tasks"
TEAM_PRESET_NOTICE = "Gemini APP 只允许增改已有预设和本书团队的内容。新建整套、删除和解绑请在 DeepWrite 客户端操作。"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def status():
    try:
        path = TASKS / "status.json"
        result = read(path)
        if time.time() - path.stat().st_mtime > 16:
            result["state"] = "offline"
        return result
    except (OSError, ValueError):
        return {"state": "offline"}


def call(tool, **args):
    if status()["state"] != "online":
        raise RuntimeError("bridge.app_offline")
    req = uuid.uuid4().hex
    inbox = TASKS / "inbox"
    tmp = inbox / (".tmp-" + req + ".json")
    out = TASKS / "outbox" / (req + ".json")
    with tmp.open("x", encoding="utf-8") as f:
        json.dump(dict(id=req, tool=tool, args=args), f, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, inbox / (req + ".json"))
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        if out.is_file():
            result = read(out)
            if result.get("error"):
                raise RuntimeError(str(result["error"]))
            if "result" in result or result.get("syncFlushed"):
                return result
        if status()["state"] != "online":
            raise RuntimeError("bridge.app_offline")
        time.sleep(.08)
    raise RuntimeError("bridge.timeout")


def wait_for_agent(response):
    while response["result"]["status"] == "running":
        time.sleep(1)
        response = call("get_agent_run", runId=response["result"]["runId"])
    return response


def create_plot_stage(title, description=None, content=""):
    title = title.strip()
    structure = call("get_catalog_structure")["result"]
    if any(stage["title"].casefold() == title.casefold()
           for stage in structure["plotStages"]):
        raise ValueError("Stage already exists. Check get_catalog_structure for its enabled state.")
    response = call("manage_catalog_structure", domain="plot",
                    baseProjectRevision=structure["projectRevision"],
                    mutation=dict(type="create", title=title, description=description or title))
    stage = next(s for s in response["result"]["plotStages"] if s["title"] == title)
    response["result"] = dict(kind="plot_stage", documentId=stage["id"], **stage)
    if content:
        try:
            doc = call("read_document", documentId=stage["id"])["result"]
            if doc["totalCharacters"]:
                raise RuntimeError("The stage already has content.")
            written = call("write_document", documentId=stage["id"],
                           baseRevision=doc["revision"], content=content)
            response["syncFlushed"] = written["syncFlushed"]
            if not written["syncFlushed"]:
                response.pop("virtualPath", None)
            elif "virtualPath" in written:
                response["virtualPath"] = written["virtualPath"]
        except RuntimeError as error:
            raise RuntimeError("Stage created (id=%s). Check its text before retrying: %s"
                               % (stage["id"], error)) from error
    return response


def main(cmd="status", *argv):
    ctx = read(ROOT / "tools/.book-context.json")
    if cmd == "status":
        return status()
    if cmd == "info":
        return dict(book=ctx, bindings=read(ROOT / "active/_bindings.json"))
    if cmd == "tools":
        return ctx["tools"]
    args, positional = {}, []
    values = iter(argv)
    for item in values:
        if item == "--json":
            args.update(json.loads(next(values)))
        elif item in ("--preset-file", "--settings-file"):
            args[item[2:-5]] = read(Path(next(values)))
        elif item == "--content-file":
            args["content"] = Path(next(values)).read_text(encoding="utf-8")
        elif item == "--wait":
            args["wait"] = True
        elif item == "--new-conversation":
            args["newConversation"] = True
        elif item.startswith("--"):
            key, *rest = item[2:].split("-")
            args[key + "".join(s.title() for s in rest)] = next(values)
        else:
            positional.append(item)
    action = positional[0] if positional else ""
    if cmd in ("team", "preset"):
        if action in ("list", "get"):
            return call("list_agent_teams" if cmd == "team" else "list_presets", **args)
        if action == "save":
            return call("save_agent_team" if cmd == "team" else "save_preset", **args)
        if cmd == "team" and action in ("add-preset", "update-preset", "configure-preset"):
            return call("manage_team_preset_member", action=action.split("-")[0], **args)
        raise ValueError(TEAM_PRESET_NOTICE)
    if ((cmd == "bindings" and action.endswith(("-team", "-preset"))) or
            (cmd == "call" and action in ("preset_test", "manage_agent_team", "manage_preset",
                                           "create_team", "create_preset")) or
            (cmd == "library" and args.get("domain") in ("team", "preset"))):
        raise ValueError(TEAM_PRESET_NOTICE)
    if cmd == "call":
        if action not in ctx["tools"]:
            raise ValueError("Tool unavailable for this book. See dw.py tools.")
        return call(action, **args)
    if cmd == "search":
        scope = args.get("scope", "book")
        roots = {"book": ("book",), "active": ("active",),
                 "all-libs": ("active", "library")}[scope]
        matches = []
        for row in read(ROOT / ".deepwrite/catalog.json"):
            path = row["path"]
            if path.split("/")[0] not in roots or not path.endswith((".md", ".json")):
                continue
            for n, line in enumerate((ROOT / path).read_text(encoding="utf-8").splitlines()):
                if action.casefold() in line.casefold():
                    matches.append(dict(path=path, line=n+1, text=line[:500]))
        return matches
    if cmd == "bindings" and action == "list":
        return call("get_work_bindings")
    if cmd == "library":
        tools = {"create": "create_bound_library", "bind": "bind_library",
                 "unbind": "unbind_library", "duplicate": "duplicate_bound_library",
                 "rename": "update_bound_library", "update": "update_bound_library",
                 "delete": "delete_bound_library", "delete-entry": "delete_bound_entry",
                 "create-entry": "create_bound_entry", "write-entry": "write_bound_entry",
                 "read-entry": "read_entry", "get": "get_library", "list": "list_libraries"}
        if action in ("delete", "delete-entry") and len(positional) != 1:
            raise ValueError("Use --library-id ID and, for delete-entry, --entry-id ENTRY. See TOOLS.md.")
        if action in tools:
            return call(tools[action], **args)
        if action in ("rename-entry", "move-entry", "duplicate-entry"):
            return call("manage_bound_entry", action=action.split("-")[0], **args)

        raise ValueError("Unknown library action. See TOOLS.md.")
    if cmd == "bindings":
        verb, _, domain = action.partition("-")
        if (verb not in ("bind", "unbind") or domain not in ("skill", "material")
                or len(positional) != 2 or args):
            raise ValueError("Usage: bindings bind-skill|unbind-skill|bind-material|unbind-material LIBRARY_ID")
        return call(verb + "_library", domain=domain, libraryId=positional[1])
    if cmd == "create-item":
        if ctx["bookType"] in ("short", "script") and args.get("kind") == "plot_stage":
            args.pop("kind")
            return create_plot_stage(**args)
        if ctx["bookType"] == "long":
            kind = args.pop("kind")
            kind = {"chapter": "chapter_card", "worldbuilding": "worldbuilding_item"}.get(kind, kind)
            meta = args.pop("meta", {})
            if "title" in args:
                meta["name" if kind == "character" else "title"] = args.pop("title")
            for key in ("volume", "arc", "type", "category"):
                if key + "Id" in args:
                    meta[key + "_id"] = args.pop(key + "Id")
            return call("create_long_item", kind=kind, meta=meta, **args)
        return call("create_catalog_item", **args)
    if cmd == "manage-doc":
        return call("manage_document", **args)
    if cmd == "long-structure":
        name = {"preview": "preview", "apply": "manage", "restore": "restore", "": "get"}[action]
        return call(name + "_long_structure", **args)
    if cmd == "run-agent":
        wait = args.pop("wait", False)
        if not args.get("prompt"):
            raise ValueError("run-agent requires --prompt TEXT")
        response = call("run_agent", message=args.pop("prompt"), **args)
        if wait:
            print("runId=" + response["result"]["runId"], file=sys.stderr, flush=True)
            return wait_for_agent(response)
        return response
    if cmd == "agent":
        if action not in ("status", "wait", "stop") or len(positional) != 2 or args:
            raise ValueError("Usage: agent status|wait|stop RUN_ID")
        tool = "stop_agent_run" if action == "stop" else "get_agent_run"
        response = call(tool, runId=positional[1])
        return wait_for_agent(response) if action == "wait" else response
    if cmd == "trash":
        if action == "restore":
            return call("restore_trash_item", trashId=positional[1])
        return call("list_trash")
    raise ValueError("See TOOLS.md")


if __name__ == "__main__":
    # Piped output on Windows uses the system code page, which escapes or rejects Chinese.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    try:
        print(json.dumps(main(*sys.argv[1:]), ensure_ascii=False, indent=2))
    except (OSError, ValueError, RuntimeError, KeyError, IndexError, StopIteration, TypeError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
