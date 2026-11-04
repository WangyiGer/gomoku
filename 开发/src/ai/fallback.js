/* ================================================================
   ai/fallback：Worker 故障时的简单威胁启发兜底落子
   ================================================================ */
/* worker 不可用时的兜底落子（简单威胁启发，仅在 worker 故障时触发） */
function fallbackMove(board, me){
  const opp = 3 - me;
  let best = null, bestS = -1;
  for(let r=0;r<SIZE;r++) for(let c=0;c<SIZE;c++){
    if(board[r][c]) continue;
    if(Game.forbid && me === BLACK && isForbidden(board, r, c)) continue;
    let s = 0;
    for(const color of [me, opp]){
      board[r][c] = color;
      if(checkWinAt(board, r, c)) s += color===me ? 1000 : 800;
      board[r][c] = EMPTY;
    }
    if(s > bestS){ bestS = s; best = {r,c}; }
  }
  // 满盘 / 全盘无威胁时 best 会退化成扫描到的第一个空点（左上角 (0,0)）；
  // 回落到天元一带。注意回落点同样要过禁手校验——不能把黑棋送回三三/四四禁手点。
  if(bestS <= 0){
    for(const [r, c] of [[7,7],[7,8],[8,7],[6,6],[8,8],[7,6],[6,8],[9,9],[5,5]]){
      if(!board[r][c] && !(Game.forbid && me === BLACK && isForbidden(board, r, c))) return { r, c };
    }
  }
  return best || { r:7, c:7 };
}
