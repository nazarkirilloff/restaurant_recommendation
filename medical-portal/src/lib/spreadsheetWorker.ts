// SheetJS runs only here, off the main thread; the file is loaded when it is first needed.
import SpreadsheetWorker from "../workers/parse.worker?worker";

export const createSpreadsheetWorker = () => new SpreadsheetWorker();
