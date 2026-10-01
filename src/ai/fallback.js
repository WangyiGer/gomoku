/* ================================================================
   ai/fallback：Worker 故障时的简单威胁启发兜底落子
   ================================================================ */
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
  return best || { r:7, c:7 };
}
