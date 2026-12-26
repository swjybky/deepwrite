export default {
  awaitingReview: "待审阅",
  continuityCommit: "连续性提交",
  combinedSaveFailed: "连续性文件与账本尚未确认保存成功，请重试。",
  savingFilesAndLedger: "正在校验并一并保存连续性文件与账本……",
  reviewFilesAndLedger: "确认文件差异后，将一并保存连续性文件与账本。",

  batchOfValueChaptersFinalChapterCheckpointValue:
    "本批 {arg0} 章 · 末章检查点 {arg1}",
  waitingForPrerequisiteFiles: "等待前序文件",
  archiving: "正在归档",
  archived: "已归档",
  archiveFailed: "归档失败",
  validating: "正在校验",
  awaitingArchive: "等待归档",
  continuityLedgerArchivalFailedTheCurrentFilesRemainSaved:
    "连续性账本归档失败，当前文件仍保留在本地。",
  theFullChapterBatchWillBeArchivedAfterAll:
    "末章汇总连续性文件全部保存后，将自动归档整个章节批次。",
  validatingBatchManuscriptsHistoricalLedgersAndFinalChapterFiles:
    "正在校验批次正文、历史账本和末章文件，并保存连续性记录……",
  theChapterBatchSharesOneContinuityRecordSavedIn:
    "整批章节已共用一条连续性记录并保存到本地账本。",
  waitingToArchiveTheContinuityLedger: "等待执行连续性账本归档。",
  continuityLedgerArchive: "连续性账本归档",
  closeAndKeepFiles: "关闭并保留文件",
  close: "关闭",
  retryArchive: "重试归档",
  deleteContinuityLedgerRecord: "删除连续性账本记录",
  deleteRecordBatchInfo: "第 {arg0} 条 · {arg1} 章 · 末章 {arg2}",
  awaitingManualConfirmation: "待人工确认",
  deletingLedgerRecord: "正在删除",
  deletedLedgerRecord: "已删除",
  deleteLedgerRecordFailed: "删除失败",
  confirmDeleteLedgerRecordMessage:
    "确认后将删除最后一条账本记录，对应章节回到待提交状态并回退关联伏笔与落点。此操作需人工确认，不会自动执行。",
  deletingLedgerRecordMessage: "正在删除最新账本记录并重建连续性投影……",
  deletedLedgerRecordMessage: "最新账本记录已删除，对应章节已回到待提交状态。",
  deleteLedgerRecordErrorFallback: "删除连续性账本记录失败，账本未改动。",
  confirmDelete: "确认删除",
  retryDelete: "重试删除"
};
