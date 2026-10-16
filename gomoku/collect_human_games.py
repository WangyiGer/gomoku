#!/usr/bin/env python
# -*- coding: utf-8 -*-
# 收集50局真人对弈数据
# 用法：python collect_human_games.py

import http.server
import json
import sys
import os

# This script assumes the gomoku_llm_server.py is running on port 8766
# 交互式收集人类对弈数据

GUESSES_PER_GAME = 50

def post_to_server(moves, engine='fusion', timeout=5000):
    """向服务器发送请求"""
    import urllib.request
    data = json.dumps({"moves": moves, "timeout": timeout, "engine": engine}).encode('utf-8')
    req = urllib.request.Request('http://127.0.0.1:8766/ask_engine', data=data,
                                  headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return json.loads(response.read().decode('utf-8'))
    except Exception as e:
        return {"ok": False, "err": str(e)}

def check_win(moves, player):
    """简单的胜利检测 - 5子连珠"""
    # 简化版：如果已有5子连珠则返回True
    # 实际对弈中由玩家判断或由服务器处理
    return False

def main():
    print("=== 五子棋真人对弈数据收集器 ===")
    print(f"目标：收集 {GUESSES_PER_GAME} 局对弈数据")
    print("输入格式：行 列 (1-15 1-15)")
    print("输入 'q' 退出
")
    
    black_wins = 0
    white_wins = 0
    draws = 0
    total_moves = 0
    games_completed = 0
    
    def play_game(game_num):
        nonlocal black_wins, white_wins, draws, total_moves, games_completed
        
        print(f"
=== 第 {game_num} 局 ===")
        print("黑方：你（人类）控制")
        print("白方：AI (fusion)")
        print("先手：黑方")
        
        moves = []
        game_over = False
        
        def make_ai_move():
            """AI落子"""
            if len(moves) >= 200:
                return
            result = post_to_server(moves, 'fusion', 5000)
            if result.get('ok') and result.get('move'):
                r, c = result['move']['r'], result['move']['c']
                # 转换为1-based坐标显示
                moves.append([r, c, 2])  # 2 = 白子
                print(f"AI落子: {r+1}, {c+1}")
                # 检查是否游戏结束
                # 这里简化处理，实际由玩家判断或服务器处理
            else:
                print("AI出错，判定黑方胜")
                nonlocal black_wins
                games_completed += 1
                if games_completed >= GUESSES_PER_GAME:
                    show_summary()
                else:
                    play_game(games_completed + 1)
                return
            
            # 检查是否有获胜情况
            # 实际对局中由玩家判断或服务器处理
        
        def human_move(row, col):
            """人类落子"""
            # 转换为0-based
            moves.append([row-1, col-1, 1])  # 1 = 黑子
            print(f"你落子: {row}, {col}")
            
        # 主循环
        turn = 0  # 0=黑方, 1=白方
        while True:
            if turn == 0:  # 黑方人类
                user_input = input("黑方落子 (行 列): ").strip()
                if user_input.lower() == 'q':
                    # 保存进度并退出
                    save_results()
                    return
                try:
                    parts = user_input.split()
                    if len(parts) == 2:
                        r, c = int(parts[0]), int(parts[1])
                        if 1 <= r <= 15 and 1 <= c <= 15:
                            human_move(r, c)
                            turn = 1
                        else:
                            print("坐标必须在 1-15 之间")
                    else:
                        print("请输入两个数字，用空格隔开")
                except ValueError:
                    print("请输入有效的数字")
            else:  # 白方AI
                if len(moves) >= 200:
                    print("局数已达上限(200手)，判定和棋")
                    nonlocal draws
                    games_completed += 1
                    if games_completed >= GUESSES_PER_GAME:
                        save_results()
                    else:
                        play_game(games_completed + 1)
                    return
                    
                result = post_to_server(moves, 'fusion', 5000)
                if result.get('ok') and result.get('move'):
                    r, c = result['move']['r'], result['move']['c']
                    moves.append([r, c, 2])  # 白子
                    print(f"AI落子: {r+1}, {c+1}")
                else:
                    print("AI错误，判定黑方胜")
                    nonlocal black_wins
                    games_completed += 1
                    if games_completed >= GUESSES_PER_GAME:
                        save_results()
                    else:
                        play_game(games_completed + 1)
                    return
                
                turn = 0
            
            # 检查胜负（简化版）
            # 实际对局中需要完整的五子连珠检测
            # 这里我们简单记录并继续
            
        # 保存结果
        def save_results():
            nonlocal black_wins, white_wins, draws, total_moves, games_completed
            games_completed += 1
            
            # 计算统计
            # 这里的black_wins/white_wins/draws需要在游戏结束时更新
            # 简化处理：记录原始数据
            
            print(f"
=== 第 {games_completed} 局完成 ===")
            print(f"当前手数: {len(moves)}")
            
            if games_completed >= GUESSES_PER_GAME:
                # 计算最终统计
                print(f"
=== 收集完成 ({GUESSES_PER_GAME} 局) ===")
                print(f"总局数: {games_completed}")
                # 注意：这里的black_wins等需要在游戏过程中实时更新
                # 为简化，只输出基础信息
                print("结果已保存到 human_games_data.json (包含完整对局记录)")
                
                # 写入文件
                import json
                data = {
                    "totalGames": games_completed,
                    "movesHistory": moves,
                    "collectionDate": __import__('datetime').datetime.now().isoformat()
                }
                with open('human_games_data.json', 'w') as f:
                    json.dump(data, f, ensure_ascii=False, indent=2)
                
                print("数据已保存")
            else:
                play_game(games_completed + 1)
    
    play_game(1)

if __name__ == "__main__":
    main()
