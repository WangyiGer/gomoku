import sys, os, random
SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPTS_DIR)
sys.path.insert(0, os.path.dirname(SCRIPTS_DIR))
from fusionlib.board import SIZE, EMPTY, BLACK, WHITE, new_board, in_board
from fusionlib.patterns import is_forbidden
print('imports ok')

rng = random.Random(1)
b = new_board()
# Place 7 stones manually
stones = [[7,7,1],[6,6,2],[8,8,2],[5,5,1],[9,9,1],[6,7,2],[7,8,2]]
for r, c, col in stones:
    b[r][c] = col
print(f'placed {len(stones)} stones')

# Check is_forbidden
print(f'is_forbidden(7,7): {is_forbidden(b, 7, 7, forbid=True)}')

# Check find_kill
from fusionlib.solver import find_kill
try:
    result = find_kill(b, BLACK, kill_type='vcf', max_depth=4)
    print(f'vcf result: {result}')
except Exception as e:
    print(f'vcf error: {type(e).__name__}: {e}')
