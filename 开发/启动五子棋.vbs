Option Explicit
' 五子棋启动器：后台静默启动本地服务（无黑窗）+ Edge 独立应用窗口（无地址栏/标签页）
Dim ws, fso, baseDir, batPath, indexFile, edgePath, appUrl, edgeCmd, rc
Set ws = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = baseDir & "\五子棋.bat"
indexFile = fso.BuildPath(baseDir, "index.html")
ws.CurrentDirectory = baseDir

If Not fso.FileExists(batPath) Then
  MsgBox "缺少 五子棋.bat，请把正式版压缩包完整解压后再试。", 48, "五子棋"
  WScript.Quit 1
End If
If Not fso.FileExists(indexFile) Then
  MsgBox "缺少 index.html，请把正式版压缩包完整解压后再试。", 48, "五子棋"
  WScript.Quit 1
End If

' 0 = 隐藏窗口；True = 等待 bat 完成健康检查。
' 不能在服务未就绪时先开 Edge，否则首屏会误报「代理离线」。
rc = ws.Run("""" & batPath & """", 0, True)
If rc <> 0 Then WScript.Quit rc

edgePath = ""
If fso.FileExists("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ElseIf fso.FileExists("C:\Program Files\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
End If

' 中文目录必须按 UTF-8 编码后再拼 file:///，否则 Edge 收到 GBK 字节会 404/白屏。
appUrl = "file:///" & UrlEncodePath(Replace(indexFile, "\", "/"))

If edgePath <> "" Then
  edgeCmd = """" & edgePath & """ --app=""" & appUrl & """ --window-size=1320,900 --no-first-run --no-default-browser-check --disable-features=Translate"
  ws.Run edgeCmd, 1, False
Else
  ws.Run "rundll32 url.dll,FileProtocolHandler """ & appUrl & """", 1, False
End If

' 将路径串按 UTF-8 逐字节做 %XX 编码（与 .NET Uri.EscapeUriString 一致）。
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
