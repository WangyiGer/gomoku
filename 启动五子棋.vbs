Option Explicit
Dim ws, fso, baseDir, batPath, edgePath, appUrl, edgeCmd
Set ws = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = baseDir & "\五子棋.bat"
ws.CurrentDirectory = baseDir

' 1) 静默拉起本地 AI 代理（pythonw 无窗口；已在运行则脚本自行秒退，不重复启动）
ws.Run """" & batPath & """", 0, False

' 2) 定位 Edge（Win10/11 自带）
edgePath = ""
If fso.FileExists("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ElseIf fso.FileExists("C:\Program Files\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
End If

' 3) 拼 file URL，并把路径按 UTF-8 百分号编码（兼容中文目录，避免不同代码页乱码）
appUrl = "file:///" & UrlEncodePath(Replace(fso.BuildPath(baseDir, "gomoku\index.html"), "\", "/"))

If edgePath <> "" Then
  edgeCmd = """" & edgePath & """ --app=""" & appUrl & """ --window-size=1320,900 --no-first-run --no-default-browser-check --disable-features=Translate"
  ws.Run edgeCmd, 1, False
Else
  ws.Run "rundll32 url.dll,FileProtocolHandler """ & appUrl & """", 1, False
End If

' 路径 URL 编码：保留字母数字、冒号、斜杠、-._，其余按 UTF-8 转 %XX
Function UrlEncodePath(s)
  Dim stm, bytes, i, b, res
  Set stm = CreateObject("ADODB.Stream")
  stm.Type = 2
  stm.Charset = "UTF-8"
  stm.Open
  stm.WriteText s
  stm.Position = 0
  stm.Type = 1
  stm.Position = 3
  bytes = stm.Read
  res = ""
  For i = 1 To LenB(bytes)
    b = AscB(MidB(bytes, i, 1))
    If (b >= 48 And b <= 57) Or (b >= 65 And b <= 90) Or (b >= 97 And b <= 122) Then
      res = res & Chr(b)
    ElseIf b = 58 Or b = 47 Or b = 45 Or b = 46 Or b = 95 Then
      res = res & Chr(b)
    Else
      res = res & "%" & Right("0" & Hex(b), 2)
    End If
  Next
  UrlEncodePath = res
End Function