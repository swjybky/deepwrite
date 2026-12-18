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
        elif item == "--content-file":
            args["content"] = Path(next(values)).read_text(encoding="utf-8")
        elif item == "--wait":
            args["wait"] = True
        elif item.startswith("--"):
            key, *rest = item[2:].split("-")
            args[key + "".join(s.title() for s in rest)] = next(values)
        else:
            positional.append(item)
    action = positional[0] if positional else ""
    if cmd == "call":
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
    if cmd == "bindings":
        resp = call("get_work_bindings")
        if action == "list":
            return resp
        current = resp["result"]
        value = positional[1]
        if action == "set-team":
            args = {"teamIds": [value]}
        else:
            op, domain = action.split("-")
            if op not in ("bind", "unbind") or domain not in ("material", "skill"):
                raise ValueError(action)
            key = "linked" + domain.title() + "LibraryIds"
            args = {key: [x for x in current[key] if x != value] + ([value] if op == "bind" else [])}
        return call("update_work_bindings", baseRevision=current["revision"], **args)
    if cmd == "library" and action == "create-entry":
        return call("manage_entry", action="create", libraryId=args.pop("lib"), **args)
    if cmd == "create-item":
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
    if cmd == "preset":
        if action == "save" and "content" in args:
            args["preset"] = json.loads(args.pop("content"))
        return call({"list": "list_presets", "save": "save_preset", "test": "preset_test"}[action], **args)
    if cmd == "run-agent":
        wait = args.pop("wait", False)
        resp = call("run_agent", message=args.pop("prompt"), **args)
        while wait and resp["result"]["status"] in ("queued", "running", "starting"):
            time.sleep(1)
            resp = call("get_agent_run", runId=resp["result"]["runId"])
        return resp
    if cmd == "trash":
        if action == "restore":
            return call("restore_trash_item", trashId=positional[1])
        return call("list_trash")
    raise ValueError("See TOOLS.md")


if __name__ == "__main__":
    try:
        print(json.dumps(main(*sys.argv[1:]), ensure_ascii=False, indent=2))
    except (OSError, ValueError, RuntimeError, KeyError, IndexError, StopIteration, TypeError) as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
