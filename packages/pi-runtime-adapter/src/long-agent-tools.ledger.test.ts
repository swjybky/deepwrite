import {
  createLongWorkspaceToolSharedState,
  type LongCommandExecutor
} from "./long-agent-tools";
import {
  describe,
  documentExecutor,
  expect,
  file,
  indexResult,
  it,
  longChapterBodyFileId,
  longChapterCardFileId,
  longChapterCharacterStateFileId,
  longChapterContinuityFilePath,
  longChapterForeshadowingChangesFileId,
  longChapterHandoffFileId,
  LongWorkspaceIndexSnapshotSchema,
  longLedgerCommitFileId,
  longTools,
  toolByName,
  twoWrittenChaptersIndex,
  vi,
  type LongWorkspaceIndexSnapshot
} from "./long-agent-tools.test-support";

function writtenChapterDocuments(
  index: ReturnType<typeof twoWrittenChaptersIndex>
) {
  const chapter = index.chapters[0]!;
  return {
    chapter,
    contents: {
      [chapter.body.id]: "正文已写完。",
      [chapter.characterState.id]: "章末状态。",
      [chapter.handoff.id]: "接续下一章。"
    }
  };
}

function threeWrittenChaptersIndex(): LongWorkspaceIndexSnapshot {
  const index = twoWrittenChaptersIndex();
  index.plot.chapterCards.push({
    id: "chapter_three",
    volumeId: "volume_one",
    primaryArcId: "arc_one",
    title: "第三章",
    narrativeOrder: 3
  });
  index.chapters.push({
    chapterCardId: "chapter_three",
    bodyStatus: "written",
    body: file(
      longChapterBodyFileId("chapter_three"),
      "long/chapters/three/body.md"
    ),
    card: file(
      longChapterCardFileId("chapter_three"),
      "long/chapters/three/card.md"
    ),
    characterState: file(
      longChapterCharacterStateFileId("chapter_three"),
      "long/chapters/three/character-state.md"
    ),
    handoff: file(
      longChapterHandoffFileId("chapter_three"),
      "long/chapters/three/handoff.md"
    ),
    foreshadowingChanges: file(
      longChapterForeshadowingChangesFileId("chapter_three"),
      longChapterContinuityFilePath("chapter_three", "foreshadowing-changes.md")
    ),
    worldReveals: null,
    characterContinuity: [],
    commitId: null
  });
  return LongWorkspaceIndexSnapshotSchema.parse(index);
}

function applyCommitToIndex(
  source: LongWorkspaceIndexSnapshot,
  chapterCardIds: readonly string[],
  commitId: string,
  mode: "text_files" | "text_files_batch" = "text_files_batch"
): LongWorkspaceIndexSnapshot {
  const next = structuredClone(source);
  const committedSet = new Set(chapterCardIds);
  for (const chapter of next.chapters) {
    if (committedSet.has(chapter.chapterCardId)) {
      chapter.commitId = commitId;
    }
  }
  const sequence = (next.ledger.commits.at(-1)?.sequence ?? 0) + 1;
  const checkpointChapterCardId = chapterCardIds.at(-1)!;
  next.ledger.commits.push({
    id: commitId,
    mode,
    sequence,
    chapterCardId: checkpointChapterCardId,
    ...(mode === "text_files_batch"
      ? {
          chapterCardIds: [...chapterCardIds],
          checkpointChapterCardId
        }
      : {}),
    committedAt: "2026-07-26T13:00:00.000Z",
    placementIds: [],
    foreshadowingBeatIds: [],
    recordFile: file(
      longLedgerCommitFileId(commitId),
      `long/ledger/${commitId}.json`
    )
  });
  const chapterById = new Map(
    next.chapters.map((chapter) => [chapter.chapterCardId, chapter])
  );
  let committedThrough: string | null = null;
  for (const card of next.plot.chapterCards) {
    if (!chapterById.get(card.id)?.commitId) break;
    committedThrough = card.id;
  }
  next.ledger.committedThroughChapterId = committedThrough;
  next.updatedAt = "2026-07-26T13:00:00.000Z";
  return LongWorkspaceIndexSnapshotSchema.parse(next);
}

function mutableDocumentExecutor(
  getIndex: () => LongWorkspaceIndexSnapshot,
  contents: Record<string, string>
) {
  return vi.fn<LongCommandExecutor>(async (command, signal) => {
    const current = getIndex();
    if (command.type === "long.getWorkspaceIndex") {
      return indexResult(current);
    }
    return documentExecutor(current, contents)(command, signal);
  });
}

describe("unified long-form tools: ledger", () => {
  it("commits continuity for a written chapter when no foreshadowing candidates exist", async () => {
    const index = twoWrittenChaptersIndex();
    const { contents } = writtenChapterDocuments(index);
    const tools = longTools({
      executor: documentExecutor(index, contents),
      activeRoot: "continuity_ledger",
      activeChapterCardId: "chapter_one",
      index
    });
    const result = await toolByName(tools, "propose_continuity_commit").execute(
      "commit",
      {
        summary: "登记第一章连续性",
        foreshadowing_touchpoint_decisions: []
      }
    );
    expect(result.details).toMatchObject({
      kind: "long-ledger-commit-proposal",
      agentId: "long",
      input: expect.objectContaining({
        chapterCardIds: ["chapter_one"],
        checkpointChapterCardId: "chapter_one",
        mode: "text_files_batch"
      })
    });
  });

  it("commits from the draft root after workspace metadata changes", async () => {
    const frozen = twoWrittenChaptersIndex();
    const live = LongWorkspaceIndexSnapshotSchema.parse({
      ...frozen,
      updatedAt: "2026-07-26T13:00:00.000Z"
    });
    const { contents } = writtenChapterDocuments(live);
    const tools = longTools({
      executor: documentExecutor(live, contents),
      activeRoot: "draft",
      activeChapterCardId: "chapter_one",
      index: frozen
    });
    const result = await toolByName(tools, "propose_continuity_commit").execute(
      "commit",
      {
        chapter_card_id: "chapter_one",
        summary: "在正文处登记第一章连续性",
        foreshadowing_touchpoint_decisions: []
      }
    );
    expect(result.details).toMatchObject({
      kind: "long-ledger-commit-proposal",
      input: expect.objectContaining({
        chapterCardIds: ["chapter_one"],
        checkpointChapterCardId: "chapter_one"
      })
    });
  });

  it("submits contiguous written chapters as one batch using only the final checkpoint files", async () => {
    const index = twoWrittenChaptersIndex();
    const first = index.chapters[0]!;
    const second = index.chapters[1]!;
    const tools = longTools({
      executor: documentExecutor(index, {
        [first.body.id]: "第一章正文。",
        [second.body.id]: "第二章正文。",
        [second.characterState.id]: "两章结束后的汇总状态。",
        [second.handoff.id]: "从第二章末继续。"
      }),
      activeRoot: "continuity_ledger",
      activeChapterCardId: "chapter_two",
      index
    });
    const result = await toolByName(tools, "propose_continuity_commit").execute(
      "batch-commit",
      {
        chapter_card_ids: ["chapter_one", "chapter_two"],
        summary: "一起登记前两章连续性",
        foreshadowing_touchpoint_decisions: []
      }
    );
    expect(result.details).toMatchObject({
      kind: "long-ledger-commit-proposal",
      input: expect.objectContaining({
        mode: "text_files_batch",
        chapterCardIds: ["chapter_one", "chapter_two"],
        checkpointChapterCardId: "chapter_two"
      })
    });
  });

  it("still rejects a commit when the live ledger prefix has changed", async () => {
    const frozen = twoWrittenChaptersIndex();
    const live = LongWorkspaceIndexSnapshotSchema.parse({
      ...frozen,
      updatedAt: "2026-07-26T13:00:00.000Z",
      chapters: frozen.chapters.map((chapter, index) =>
        index === 0 ? { ...chapter, commitId: "commit_one" } : chapter
      ),
      ledger: {
        committedThroughChapterId: "chapter_one",
        commits: [
          {
            id: "commit_one",
            mode: "text_files",
            sequence: 1,
            chapterCardId: "chapter_one",
            committedAt: "2026-07-26T13:00:00.000Z",
            placementIds: [],
            foreshadowingBeatIds: [],
            recordFile: file(
              longLedgerCommitFileId("commit_one"),
              "long/ledger/commit-one.json"
            )
          }
        ]
      }
    });
    const { contents } = writtenChapterDocuments(live);
    const tools = longTools({
      executor: documentExecutor(live, contents),
      activeRoot: "draft",
      activeChapterCardId: "chapter_two",
      index: frozen
    });
    await expect(
      toolByName(tools, "propose_continuity_commit").execute("commit", {
        chapter_card_id: "chapter_two",
        summary: "登记第二章连续性",
        foreshadowing_touchpoint_decisions: []
      })
    ).rejects.toThrow(
      "Long workspace context no longer matches the loaded workspace index."
    );
  });

  it("allows consecutive combined continuity commits in one run after earlier batches land and overlay clears", async () => {
    const frozen = threeWrittenChaptersIndex();
    let live = structuredClone(frozen);
    const [first, second, third] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [second!.body.id]: "第二章正文。",
      [third!.body.id]: "第三章正文。"
    };
    const sharedState = createLongWorkspaceToolSharedState();
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      activeChapterCardId: "chapter_one",
      index: frozen,
      sharedState
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    const firstProposal = await commitTool.execute("commit-1", {
      chapter_card_ids: ["chapter_one"],
      summary: "登记第一章连续性",
      foreshadowing_touchpoint_decisions: [],
      documents: {
        chapter_end_state: "第一章章末状态。",
        handoff: "第一章接续包。"
      }
    });
    expect(firstProposal.details).toMatchObject({
      kind: "long-continuity-commit-proposal"
    });
    if (firstProposal.details.kind !== "long-continuity-commit-proposal") {
      throw new Error("Expected a combined continuity commit proposal.");
    }
    const firstCommitId = firstProposal.details.input.preparation!.commitId;
    live = applyCommitToIndex(live, ["chapter_one"], firstCommitId);
    // Mimic request-approval settlement clearing the proposal overlay mid-run.
    sharedState.proposalOverlay.clear();

    const secondProposal = await commitTool.execute("commit-2", {
      chapter_card_ids: ["chapter_two", "chapter_three"],
      summary: "登记第二至三章连续性",
      foreshadowing_touchpoint_decisions: [],
      documents: {
        chapter_end_state: "第三章章末状态。",
        handoff: "第三章接续包。"
      }
    });
    expect(secondProposal.details).toMatchObject({
      kind: "long-continuity-commit-proposal",
      input: expect.objectContaining({
        chapterCardIds: ["chapter_two", "chapter_three"],
        checkpointChapterCardId: "chapter_three"
      })
    });
  });

  it("allows consecutive legacy continuity commits in one run with Core-assigned commit ids", async () => {
    const frozen = threeWrittenChaptersIndex();
    let live = structuredClone(frozen);
    const [first, second, third] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [first!.characterState.id]: "第一章状态。",
      [first!.handoff.id]: "第一章接续。",
      [second!.body.id]: "第二章正文。",
      [second!.characterState.id]: "第二章状态。",
      [second!.handoff.id]: "第二章接续。",
      [third!.body.id]: "第三章正文。",
      [third!.characterState.id]: "第三章状态。",
      [third!.handoff.id]: "第三章接续。"
    };
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      activeChapterCardId: "chapter_one",
      index: frozen
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    await commitTool.execute("commit-1", {
      chapter_card_id: "chapter_one",
      summary: "登记第一章",
      foreshadowing_touchpoint_decisions: []
    });
    live = applyCommitToIndex(live, ["chapter_one"], "commit_core_generated_1");

    await commitTool.execute("commit-2", {
      chapter_card_id: "chapter_two",
      summary: "登记第二章",
      foreshadowing_touchpoint_decisions: []
    });
    live = applyCommitToIndex(live, ["chapter_two"], "commit_core_generated_2");

    const thirdProposal = await commitTool.execute("commit-3", {
      chapter_card_id: "chapter_three",
      summary: "登记第三章",
      foreshadowing_touchpoint_decisions: []
    });
    expect(thirdProposal.details).toMatchObject({
      kind: "long-ledger-commit-proposal",
      input: expect.objectContaining({
        chapterCardIds: ["chapter_three"],
        checkpointChapterCardId: "chapter_three"
      })
    });
  });

  it("shares in-run continuity watermark progression across sibling tool contexts via sharedState", async () => {
    const frozen = twoWrittenChaptersIndex();
    let live = structuredClone(frozen);
    const [first, second] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [first!.characterState.id]: "第一章状态。",
      [first!.handoff.id]: "第一章接续。",
      [second!.body.id]: "第二章正文。",
      [second!.characterState.id]: "第二章状态。",
      [second!.handoff.id]: "第二章接续。"
    };
    const sharedState = createLongWorkspaceToolSharedState();
    const executor = mutableDocumentExecutor(() => live, contents);
    const firstContextTools = longTools({
      executor,
      activeRoot: "continuity_ledger",
      index: frozen,
      sharedState
    });
    const secondContextTools = longTools({
      executor,
      activeRoot: "continuity_ledger",
      index: frozen,
      sharedState
    });

    await toolByName(firstContextTools, "propose_continuity_commit").execute(
      "commit-1",
      {
        chapter_card_id: "chapter_one",
        summary: "登记第一章",
        foreshadowing_touchpoint_decisions: []
      }
    );
    live = applyCommitToIndex(live, ["chapter_one"], "commit_shared_1");

    const secondResult = await toolByName(
      secondContextTools,
      "propose_continuity_commit"
    ).execute("commit-2", {
      chapter_card_id: "chapter_two",
      summary: "登记第二章",
      foreshadowing_touchpoint_decisions: []
    });
    expect(secondResult.details).toMatchObject({
      kind: "long-ledger-commit-proposal",
      input: expect.objectContaining({
        chapterCardIds: ["chapter_two"]
      })
    });
  });

  it("allows advancing across a pre-existing committed chapter when an in-run commit fills the gap", async () => {
    const frozen = applyCommitToIndex(
      threeWrittenChaptersIndex(),
      ["chapter_two"],
      "commit_preexisting"
    );
    expect(frozen.ledger.committedThroughChapterId).toBeNull();
    let live = structuredClone(frozen);
    const [first, , third] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [first!.characterState.id]: "第一章状态。",
      [first!.handoff.id]: "第一章接续。",
      [third!.body.id]: "第三章正文。",
      [third!.characterState.id]: "第三章状态。",
      [third!.handoff.id]: "第三章接续。"
    };
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      index: frozen
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    await commitTool.execute("commit-gap", {
      chapter_card_id: "chapter_one",
      summary: "补登第一章",
      foreshadowing_touchpoint_decisions: []
    });
    live = applyCommitToIndex(live, ["chapter_one"], "commit_gap_1");
    expect(live.ledger.committedThroughChapterId).toBe("chapter_two");

    const thirdResult = await commitTool.execute("commit-third", {
      chapter_card_id: "chapter_three",
      summary: "登记第三章",
      foreshadowing_touchpoint_decisions: []
    });
    expect(thirdResult.details).toMatchObject({
      kind: "long-ledger-commit-proposal",
      input: expect.objectContaining({
        chapterCardIds: ["chapter_three"]
      })
    });
  });

  it("rejects external ledger advances beyond what this run proposed", async () => {
    const frozen = threeWrittenChaptersIndex();
    let live = structuredClone(frozen);
    const [first, , third] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [first!.characterState.id]: "第一章状态。",
      [first!.handoff.id]: "第一章接续。",
      [third!.body.id]: "第三章正文。",
      [third!.characterState.id]: "第三章状态。",
      [third!.handoff.id]: "第三章接续。"
    };
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      index: frozen
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    await commitTool.execute("commit-1", {
      chapter_card_id: "chapter_one",
      summary: "登记第一章",
      foreshadowing_touchpoint_decisions: []
    });
    live = applyCommitToIndex(live, ["chapter_one"], "commit_in_run");
    // External commit advances past chapter_two without this run proposing it.
    live = applyCommitToIndex(live, ["chapter_two"], "commit_external");

    await expect(
      commitTool.execute("commit-3", {
        chapter_card_id: "chapter_three",
        summary: "登记第三章",
        foreshadowing_touchpoint_decisions: []
      })
    ).rejects.toThrow(
      "Long workspace context no longer matches the loaded workspace index."
    );
  });

  it("rejects an external commit whose id does not match a combined proposal from this run", async () => {
    const frozen = twoWrittenChaptersIndex();
    let live = structuredClone(frozen);
    const [first, second] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [second!.body.id]: "第二章正文。"
    };
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      index: frozen
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    await commitTool.execute("commit-1", {
      chapter_card_id: "chapter_one",
      summary: "登记第一章",
      foreshadowing_touchpoint_decisions: [],
      documents: {
        chapter_end_state: "状态。",
        handoff: "接续。"
      }
    });
    // Suppose the user rejected the combined proposal and committed chapter_one externally.
    live = applyCommitToIndex(live, ["chapter_one"], "commit_external_other");

    await expect(
      commitTool.execute("commit-2", {
        chapter_card_id: "chapter_two",
        summary: "登记第二章",
        foreshadowing_touchpoint_decisions: [],
        documents: {
          chapter_end_state: "第二章状态。",
          handoff: "第二章接续。"
        }
      })
    ).rejects.toThrow(
      "Long workspace context no longer matches the loaded workspace index."
    );
  });

  it("rejects watermark regression when a previously committed chapter is uncommitted externally", async () => {
    const frozen = applyCommitToIndex(
      threeWrittenChaptersIndex(),
      ["chapter_one"],
      "commit_initial"
    );
    let live = structuredClone(frozen);
    const [, second, third] = live.chapters;
    const contents = {
      [second!.body.id]: "第二章正文。",
      [second!.characterState.id]: "第二章状态。",
      [second!.handoff.id]: "第二章接续。",
      [third!.body.id]: "第三章正文。",
      [third!.characterState.id]: "第三章状态。",
      [third!.handoff.id]: "第三章接续。"
    };
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      index: frozen
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    await commitTool.execute("commit-2", {
      chapter_card_id: "chapter_two",
      summary: "登记第二章",
      foreshadowing_touchpoint_decisions: []
    });
    // External deletion removes chapter_one's commit, regressing committedThroughChapterId to null.
    live = applyCommitToIndex(
      threeWrittenChaptersIndex(),
      ["chapter_two"],
      "commit_two_only"
    );
    expect(live.ledger.committedThroughChapterId).toBeNull();

    await expect(
      commitTool.execute("commit-3", {
        chapter_card_id: "chapter_three",
        summary: "登记第三章",
        foreshadowing_touchpoint_decisions: []
      })
    ).rejects.toThrow(
      "Long workspace context no longer matches the loaded workspace index."
    );
  });

  it("reports already committed when retrying a chapter committed earlier in the same run", async () => {
    const frozen = twoWrittenChaptersIndex();
    let live = structuredClone(frozen);
    const [first] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [first!.characterState.id]: "第一章状态。",
      [first!.handoff.id]: "第一章接续。"
    };
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      index: frozen
    });
    const commitTool = toolByName(tools, "propose_continuity_commit");

    await commitTool.execute("commit-1", {
      chapter_card_id: "chapter_one",
      summary: "登记第一章",
      foreshadowing_touchpoint_decisions: []
    });
    live = applyCommitToIndex(live, ["chapter_one"], "commit_first");

    await expect(
      commitTool.execute("commit-1-duplicate", {
        chapter_card_id: "chapter_one",
        summary: "重复登记第一章",
        foreshadowing_touchpoint_decisions: []
      })
    ).rejects.toThrow(
      /The target long chapter is already committed.*commit_first.*review_commit_id.*delete\(id="commit_first"\)/u
    );
  });

  it("proposes LIFO deletion for the latest ledger commit, rejects historical commits, and allows recommitting after rollback", async () => {
    let live = applyCommitToIndex(
      applyCommitToIndex(
        twoWrittenChaptersIndex(),
        ["chapter_one"],
        "commit_first"
      ),
      ["chapter_two"],
      "commit_second"
    );
    const frozen = structuredClone(live);
    const [first, second] = live.chapters;
    const contents = {
      [first!.body.id]: "第一章正文。",
      [first!.characterState.id]: "第一章状态。",
      [first!.handoff.id]: "第一章接续。",
      [second!.body.id]: "第二章正文。",
      [second!.characterState.id]: "第二章状态。",
      [second!.handoff.id]: "第二章接续。"
    };
    const tools = longTools({
      executor: mutableDocumentExecutor(() => live, contents),
      activeRoot: "continuity_ledger",
      writeApprovalMode: "auto-approve",
      index: frozen
    });
    const deleteTool = toolByName(tools, "delete");
    const commitTool = toolByName(tools, "propose_continuity_commit");

    // Historical commit fails LIFO validation with explicit guidance.
    await expect(
      deleteTool.execute("del-old", { id: "commit_first" })
    ).rejects.toThrow(/LIFO.*commit_first.*commit_second/u);

    // Passing document or chapter_id for a commit id is rejected.
    await expect(
      deleteTool.execute("del-doc", {
        id: "commit_second",
        document: "handoff"
      })
    ).rejects.toThrow(/不要传 document 或 chapter_id/u);

    // Non-latest already committed error guides review_commit_id and LIFO rollback.
    await expect(
      commitTool.execute("recommit-old", {
        chapter_card_id: "chapter_one",
        summary: "重提第一章",
        foreshadowing_touchpoint_decisions: []
      })
    ).rejects.toThrow(
      /The target long chapter is already committed.*commit_first.*非最新账本记录.*commit_second/u
    );

    // Deleting the latest commit produces a mandatory manual-confirmation proposal even in auto-approve mode.
    const deleteResult = await deleteTool.execute("del-latest", {
      id: "commit_second",
      summary: "删除最新第二章账本以便重提"
    });
    const deleteText =
      deleteResult.content[0]?.type === "text"
        ? deleteResult.content[0].text
        : "";
    expect(deleteText).toContain("必须等待用户在审批卡上人工确认");
    expect(deleteText).not.toContain("已提交自动保存");
    expect(deleteResult.details).toEqual({
      kind: "long-ledger-commit-delete-proposal",
      bookId: "longbook_tools",
      agentId: "long",
      commitId: "commit_second",
      chapterCardIds: ["chapter_two"],
      checkpointChapterCardId: "chapter_two",
      sequence: 2,
      summary: "删除最新第二章账本以便重提"
    });

    // Simulate user confirming deletion via deleteLedgerCommit: chapter_two returns to pending commit.
    live = applyCommitToIndex(
      twoWrittenChaptersIndex(),
      ["chapter_one"],
      "commit_first"
    );

    // In the same run, AI can now re-submit chapter_two through propose_continuity_commit.
    const recommitResult = await commitTool.execute("recommit-two", {
      chapter_card_id: "chapter_two",
      summary: "重新登记第二章连续性记录",
      foreshadowing_touchpoint_decisions: []
    });
    expect(recommitResult.details).toMatchObject({
      kind: "long-ledger-commit-proposal",
      bookId: "longbook_tools",
      summary: "重新登记第二章连续性记录"
    });
  });

  it("rejects deleting a ledger commit when ledger is empty or commit id does not exist", async () => {
    const empty = twoWrittenChaptersIndex();
    const tools = longTools({
      executor: documentExecutor(
        empty,
        writtenChapterDocuments(empty).contents
      ),
      activeRoot: "continuity_ledger",
      index: empty
    });
    const deleteTool = toolByName(tools, "delete");

    await expect(
      deleteTool.execute("del-empty", { id: "commit_missing" })
    ).rejects.toThrow("当前连续性账本没有可删除的提交记录。");

    const oneCommit = applyCommitToIndex(
      twoWrittenChaptersIndex(),
      ["chapter_one"],
      "commit_first"
    );
    const toolsWithOne = longTools({
      executor: documentExecutor(
        oneCommit,
        writtenChapterDocuments(oneCommit).contents
      ),
      activeRoot: "continuity_ledger",
      index: oneCommit
    });
    await expect(
      toolByName(toolsWithOne, "delete").execute("del-missing", {
        id: "commit_other"
      })
    ).rejects.toThrow("连续性账本记录 commit_other 不存在。");
  });

  it("still rejects book mismatches and missing chapters in the loaded workspace index", async () => {
    const frozen = twoWrittenChaptersIndex();
    const otherBook = LongWorkspaceIndexSnapshotSchema.parse({
      ...frozen,
      bookId: "longbook_other"
    });
    const tools = longTools({
      executor: documentExecutor(
        frozen,
        writtenChapterDocuments(frozen).contents
      ),
      activeRoot: "continuity_ledger",
      activeChapterCardId: "chapter_one",
      index: otherBook
    });
    await expect(
      toolByName(tools, "propose_continuity_commit").execute("wrong-book", {
        chapter_card_id: "chapter_one",
        summary: "跨作品提交",
        foreshadowing_touchpoint_decisions: []
      })
    ).rejects.toThrow(
      "Long workspace context no longer matches the loaded workspace index."
    );

    const sameBookTools = longTools({
      executor: documentExecutor(
        frozen,
        writtenChapterDocuments(frozen).contents
      ),
      activeRoot: "continuity_ledger",
      index: frozen
    });
    await expect(
      toolByName(sameBookTools, "propose_continuity_commit").execute(
        "missing-chapter",
        {
          chapter_card_id: "chapter_missing",
          summary: "不存在的章节",
          foreshadowing_touchpoint_decisions: []
        }
      )
    ).rejects.toThrow(
      "Long workspace target chapter no longer matches the loaded workspace index."
    );
  });
});
