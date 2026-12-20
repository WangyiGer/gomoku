import sys, os, random
SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPTS_DIR)
sys.path.insert(0, os.path.dirname(SCRIPTS_DIR))
from fusionlib.board import SIZE, EMPTY, BLACK, WHITE, new_board, board_from_moves, in_board
from fusionlib.patterns import is_forbidden
from fusionlib.solver import find_kill
print('imports ok')

rng = random.Random(1)
b = new_board()
moves = []
for i in range(10):
    color = BLACK if i % 2 == 0 else WHITE
    r, c = rng.randint(4, 10), rng.randint(4, 10)
    if b[r][c] == EMPTY and (color != BLACK or not is_forbidden(b, r, c, forbid=True)):
        b[r][c] = color
        moves.append([r, c, color])
print(f'opening: {len(moves)} moves')

try:
    result = find_kill(b, BLACK, kill_type='vcf', max_depth=4)
    print(f'vcf: {result}')
except Exception as e:
    print(f'vcf error: {e}')
