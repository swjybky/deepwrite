export const APP_READY_SINGLE_LOCALE_DATA_BUDGET_BYTES = 450_000;

export function assertStartupLocaleBudget({ locale, rawBytes }) {
  if (rawBytes >= APP_READY_SINGLE_LOCALE_DATA_BUDGET_BYTES) {
    throw new Error(
      `Renderer startup single-locale language data (${locale}) reaches or exceeds its ${APP_READY_SINGLE_LOCALE_DATA_BUDGET_BYTES.toLocaleString("en-US")} B budget.`
    );
  }
}
