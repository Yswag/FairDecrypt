/** 讓出 JS 執行緒一格，讓已排入的狀態更新先畫出來，再接著做同步的重活。 */
export function nextFrame(): Promise<void> {
  return new Promise<void>(resolve => setTimeout(resolve, 16))
}
