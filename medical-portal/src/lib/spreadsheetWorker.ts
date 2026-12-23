// The one place that imports the inlined worker, so it is bundled once.
import SpreadsheetWorker from "../workers/parse.worker?worker&inline";

export const createSpreadsheetWorker = () => new SpreadsheetWorker();
