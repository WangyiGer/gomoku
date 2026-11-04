Option Explicit
Dim ws, fso, baseDir, batPath, edgePath, appUrl, edgeCmd
Set ws = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = baseDir & "\������.bat"
ws.CurrentDirectory = baseDir

' 1) ��Ĭ���𱾵� AI ������pythonw �޴��ڣ�����������ű��������ˣ����ظ�������
ws.Run """" & batPath & """", 0, False

' 2) ��λ Edge��Win10/11 �Դ���
edgePath = ""
If fso.FileExists("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
ElseIf fso.FileExists("C:\Program Files\Microsoft\Edge\Application\msedge.exe") Then
  edgePath = "C:\Program Files\Microsoft\Edge\Application\msedge.exe"
End If

' 3) ƴ file URL������·���� UTF-8 �ٷֺű��루��������Ŀ¼�����ⲻͬ����ҳ���룩
appUrl = "file:///" & UrlEncodePath(Replace(fso.BuildPath(baseDir, "index.html"), "\", "/"))

If edgePath <> "" Then
  edgeCmd = """" & edgePath & """ --app=""" & appUrl & """ --window-size=1320,900 --no-first-run --no-default-browser-check --disable-features=Translate"
  ws.Run edgeCmd, 1, False
Else
  ws.Run "rundll32 url.dll,FileProtocolHandler """ & appUrl & """", 1, False
End If

' ·�� URL ���룺������ĸ���֡�ð�š�б�ܡ�-._�����ఴ UTF-8 ת %XX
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