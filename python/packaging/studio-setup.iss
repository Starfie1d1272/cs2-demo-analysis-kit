; Complete offline onedir installer. Inno's uninstall log is the only ownership record.
#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef ArtifactVersion
  #define ArtifactVersion AppVersion
#endif
#ifndef PayloadDir
  #define PayloadDir "..\dist\dak-studio"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif
#define AppId "{FCC65984-6FD6-4003-96FF-7029F2376C83}"
#define UninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\" + AppId + "_is1"

[Setup]
AppId={{FCC65984-6FD6-4003-96FF-7029F2376C83}
AppName=DAK Studio
AppVersion={#AppVersion}
AppPublisher=Starfie1d1272
AppPublisherURL=https://github.com/Starfie1d1272/cs2-demo-analysis-kit
DefaultDirName={localappdata}\Programs\DAK Studio
DisableDirPage=no
DisableProgramGroupPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64os
ArchitecturesInstallIn64BitMode=x64os
MinVersion=10.0.17763
OutputDir={#OutputDir}
OutputBaseFilename=DAK-Studio-Setup-{#ArtifactVersion}
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\dak-studio.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
CloseApplicationsFilter=dak-studio.exe,*.dll
UsePreviousAppDir=yes
UninstallLogMode=append
SetupLogging=yes

[Languages]
Name: "chinesesimp"; MessagesFile: "ChineseSimplified.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
chinesesimp.WelcomeLabel2=安装完整应用及快捷方式，无需手动搬动内部 EXE。%n%n安装到当前用户目录，可修改路径。升级或重新运行安装器可修复应用文件，用户资料和授权会保留。
chinesesimp.FinishedLabel=安装已完成。使用快捷方式打开应用；用户资料和日志保存在本机用户目录中。

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; Flags: unchecked

[Files]
Source: "{#PayloadDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{userprograms}\DAK Studio"; Filename: "{app}\dak-studio.exe"; WorkingDir: "{app}"
Name: "{userdesktop}\DAK Studio"; Filename: "{app}\dak-studio.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\dak-studio.exe"; Description: "启动 DAK Studio"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\dak-studio.exe"; WorkingDir: "{app}"; Flags: nowait; Check: ShouldRelaunchAfterUpdate

[Code]
var
  InstallStage: String;
  UpdateMode: Boolean;
  UpdateId: String;
  LibraryPage: TInputDirWizardPage;
  ExplicitUserdata: String;

function ShouldRelaunchAfterUpdate(): Boolean;
begin
  Result := UpdateMode and WizardSilent() and (UpdateId <> '');
end;

procedure ReadUpdateParams();
var
  I: Integer;
  Param: String;
begin
  UpdateMode := False;
  UpdateId := '';
  ExplicitUserdata := '';
  for I := 1 to ParamCount do begin
    Param := ParamStr(I);
    if CompareText(Param, '/DAK_UPDATE_RELAUNCH=1') = 0 then
      UpdateMode := True
    else if CompareText(Copy(Param, 1, 15), '/DAK_UPDATE_ID=') = 0 then
      UpdateId := Copy(Param, 16, Length(Param))
    else if CompareText(Copy(Param, 1, 14), '/DAK_DATA_DIR=') = 0 then
      ExplicitUserdata := Copy(Param, 15, Length(Param));
  end;
end;

procedure LogInstallStage(const Stage: String);
begin
  InstallStage := Stage;
  Log('DAK installer stage=' + Stage);
end;

function InstallLogGuidance(): String;
var
  LogPath: String;
begin
  LogPath := ExpandConstant('{log}');
  if LogPath <> '' then
    Result := '本机安装日志：' + LogPath
  else
    Result := '未能取得安装日志位置；可在 Windows「运行」中输入 %TEMP% 查找本次 Setup Log。安装器未启动或临时目录不可写时，日志可能未生成。';
  Result := Result + #13#10 +
    '失败后先保留原报错和日志，根据错误修复目录权限、关闭占用程序或修复明确缺失的运行库后再试；不要关闭安全保护。' + #13#10 +
    '日志只保存在本机，不会自动上传。分享副本前请替换用户名、个人路径和敏感内容，保留时间、阶段、错误与文件名；不要直接公开原日志。';
end;

procedure ShowInstallLogGuidance(Sender: TObject);
begin
  SuppressibleMsgBox(InstallLogGuidance(), mbInformation, MB_OK, IDOK);
end;

function InitializeSetup(): Boolean;
begin
  ReadUpdateParams();
  LogInstallStage('initialize');
  if UpdateMode then
    Log('DAK installer updateMode=1 updateId=' + UpdateId);
  Result := True;
end;

function DefaultLibraryDir(): String;
begin
  Result := ExpandConstant('{userappdata}\DAK Studio\userdata');
end;

function ManagedApplicationDirectory(): String;
begin
  if not RegQueryStringValue(HKCU64, '{#UninstallKey}', 'Inno Setup: App Path', Result) then
    Result := '';
end;

procedure InitializeWizard();
var
  LogButton: TNewButton;
begin
  if (ManagedApplicationDirectory() = '') and not UpdateMode then begin
    LibraryPage := CreateInputDirPage(wpSelectDir,
      '保留原资料库', '首次安装保留默认位置；从旧版迁移时选择旧版「数据管理」显示的资料库路径。',
      '先退出所有旧版 Studio。交接后只从新版入口使用此资料库，原版不识别新版锁。安装器不会移动、删除或覆盖原资料。',
      False, '');
    LibraryPage.Add('资料库路径：');
    if ExplicitUserdata <> '' then
      LibraryPage.Values[0] := ExplicitUserdata
    else
      LibraryPage.Values[0] := DefaultLibraryDir();
  end;
  LogButton := TNewButton.Create(WizardForm);
  LogButton.Parent := WizardForm;
  LogButton.Caption := '本机安装日志';
  LogButton.Width := ScaleX(110);
  LogButton.Height := WizardForm.CancelButton.Height;
  LogButton.Left := ScaleX(8);
  LogButton.Top := WizardForm.CancelButton.Top;
  LogButton.OnClick := @ShowInstallLogGuidance;
end;

procedure DeinitializeSetup();
begin
  Log('DAK installer exit.lastStage=' + InstallStage);
end;

function GetFileAttributesW(Name: String): Cardinal;
  external 'GetFileAttributesW@kernel32.dll stdcall';

function HasContents(const Dir: String): Boolean;
var
  Entry: TFindRec;
  Attributes, ErrorCode: Cardinal;
begin
  // Absence is different from access denied or failure to enumerate.
  Result := True;
  Attributes := GetFileAttributesW(Dir);
  if Attributes = $FFFFFFFF then begin
    ErrorCode := DLLGetLastError;
    Result := (ErrorCode <> 2) and (ErrorCode <> 3);
    Exit;
  end;
  if ((Attributes and $10) = 0) or ((Attributes and $400) <> 0) then
    Exit;
  if FindFirst(AddBackslash(Dir) + '*', Entry) then begin
    Result := False;
    try
      repeat
        if (Entry.Name <> '.') and (Entry.Name <> '..') then begin
          Result := True;
          Break;
        end;
      until not FindNext(Entry);
    finally
      FindClose(Entry);
    end;
  end;
end;

function NormalizedDir(const Raw: String): String;
begin
  Result := RemoveBackslashUnlessRoot(ExpandFileName(Raw));
end;

function IsSameOrChild(const Path, Root: String): Boolean;
var
  Normal, Prefix: String;
begin
  Normal := NormalizedDir(Path);
  Prefix := AddBackslash(NormalizedDir(Root));
  Result := (CompareText(Normal, NormalizedDir(Root)) = 0) or
    (CompareText(Copy(Normal, 1, Length(Prefix)), Prefix) = 0);
end;

function HasReparseParent(const Dir: String): Boolean;
var
  Probe, Parent: String;
  Attributes, ErrorCode: Cardinal;
begin
  Result := False;
  Probe := NormalizedDir(Dir);
  Parent := ExtractFileDir(Probe);
  while (Parent <> '') and (CompareText(Parent, Probe) <> 0) do begin
    Attributes := GetFileAttributesW(Probe);
    if Attributes = $FFFFFFFF then begin
      ErrorCode := DLLGetLastError;
      if (ErrorCode <> 2) and (ErrorCode <> 3) then begin
        Result := True;
        Exit;
      end;
    end else if ((Attributes and $400) <> 0) or ((Attributes and $10) = 0) then begin
      Result := True;
      Exit;
    end;
    Probe := Parent;
    Parent := ExtractFileDir(Probe);
  end;
end;

function HasReparseDescendant(const Dir: String): Boolean;
var
  Entry: TFindRec;
begin
  Result := True; // Fail closed if this existing directory cannot be enumerated.
  if FindFirst(AddBackslash(Dir) + '*', Entry) then begin
    Result := False;
    try
      repeat
        if (Entry.Name <> '.') and (Entry.Name <> '..') then begin
          if (Entry.Attributes and $400) <> 0 then begin
            Result := True;
            Exit;
          end;
          if (Entry.Attributes and $10) <> 0 then begin
            if HasReparseDescendant(AddBackslash(Dir) + Entry.Name) then begin
              Result := True;
              Exit;
            end;
          end;
        end;
      until not FindNext(Entry);
    finally
      FindClose(Entry);
    end;
  end;
end;

function PriorStudioStopped(): Boolean;
var
  Locator, Service, Processes: Variant;
begin
  Result := False;
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Service := Locator.ConnectServer('.', 'root\cimv2');
    Processes := Service.ExecQuery('SELECT ProcessId FROM Win32_Process WHERE Name = ''dak-studio.exe''');
    Result := Processes.Count = 0;
  except
    Log('Could not verify that prior Studio processes have exited.');
  end;
end;

function IsProgramRoot(const Dir: String): Boolean;
var
  Normal, Parent: String;
begin
  Normal := NormalizedDir(Dir);
  Parent := ExtractFileDir(Normal);
  Result := (Parent = '') or (CompareText(Normal, Parent) = 0);
end;

function HasOwnedUninstaller(const Dir: String): Boolean;
var
  Raw, Exe, Name: String;
begin
  Result := False;
  if not RegQueryStringValue(HKCU64, '{#UninstallKey}', 'UninstallString', Raw) then
    Exit;
  Exe := RemoveQuotes(Trim(Raw));
  Name := ExtractFileName(Exe);
  if (CompareText(ExtractFileDir(Exe), NormalizedDir(Dir)) <> 0) or
     (CompareText(Copy(Name, 1, 5), 'unins') <> 0) or
     (CompareText(ExtractFileExt(Name), '.exe') <> 0) then
    Exit;
  Result := FileExists(Exe) and FileExists(ChangeFileExt(Exe, '.dat'));
end;

function InitializeUninstall(): Boolean;
var
  Target: String;
begin
  Target := NormalizedDir(ExpandConstant('{app}'));
  Result := False;
  if IsProgramRoot(Target) or HasReparseParent(Target) then begin
    Log('DAK uninstall.directory.rejected: unsafe application root');
  end else if HasReparseDescendant(Target) then begin
    Log('DAK uninstall.directory.rejected: unverifiable application subtree');
  end else
    Result := True;
  if not Result then
    SuppressibleMsgBox('程序目录含链接或无法安全验证，已停止卸载。请保留资料并修复目录后再试。',
      mbError, MB_OK, IDOK);
end;

function ValidateDirectory(): String;
var
  PreviousDir: String;
  PreviousVersion: String;
  PreviousPacked, TargetPacked: Int64;
  Target, DataDir: String;
begin
  Result := '';
  Target := NormalizedDir(WizardDirValue);
  if IsProgramRoot(Target) or HasReparseParent(Target) then begin
    Result := '请选择独立的程序目录，不能使用磁盘根目录、系统联接或无法验证的路径。';
    Exit;
  end;
  if RegKeyExists(HKCU64, '{#UninstallKey}') then begin
    if not RegQueryStringValue(HKCU64, '{#UninstallKey}', 'Inno Setup: App Path', PreviousDir) or
       (Trim(PreviousDir) = '') or not DirExists(PreviousDir) or
       not FileExists(AddBackslash(PreviousDir) + 'dak-studio.exe') or
       not HasOwnedUninstaller(PreviousDir) then begin
      Result := '已有安装记录无法验证，请先通过 Windows 设置修复或卸载原安装，勿覆盖未知目录。';
      Exit;
    end;
    if CompareText(Target, NormalizedDir(PreviousDir)) <> 0 then
      Result := '已有安装：' + PreviousDir + #13#10 + '升级/修复请选择原目录；如需更换目录，请先从 Windows 设置卸载。用户资料会保留。';
    if not RegQueryStringValue(HKCU64, '{#UninstallKey}', 'DisplayVersion', PreviousVersion) then
      Result := '已有安装版本记录无法验证，请先通过 Windows 设置卸载再安装。'
    else begin
      if not StrToVersion(PreviousVersion, PreviousPacked) then
        Result := '已有安装版本记录无效，请先通过 Windows 设置卸载再安装。'
      else if StrToVersion('{#AppVersion}', TargetPacked) then
        if ComparePackedVersion(PreviousPacked, TargetPacked) > 0 then
          Result := '已安装更新版本；请使用相同或更高版本的安装器。';
    end;
  end else if HasContents(Target) then
    Result := '所选目录不是本安装器管理的安装，且不为空。请选择新的空目录；旧 ZIP 请保留完整目录，勿直接覆盖。';
  DataDir := DefaultLibraryDir();
  if not RegQueryStringValue(HKCU64, 'Software\Starfie1d1272\DAK Studio', 'UserdataPath', DataDir) then
    DataDir := DefaultLibraryDir();
  if Assigned(LibraryPage) and (Trim(LibraryPage.Values[0]) <> '') then begin
    DataDir := Trim(LibraryPage.Values[0]);
    if (CompareText(NormalizedDir(DataDir), DefaultLibraryDir()) <> 0) and
      ((CompareText(DataDir, ExpandFileName(DataDir)) <> 0) or
       not DirExists(DataDir) or not FileExists(AddBackslash(DataDir) + 'studio.sqlite')) then
      Result := '资料库必须是现有的目录，且包含 studio.sqlite。请核对旧版「数据管理」显示的路径。';
  end;
  if IsSameOrChild(Target, DataDir) or IsSameOrChild(DataDir, Target)
    or IsSameOrChild(Target, ExpandConstant('{userappdata}\DAK Studio')) then
    Result := '资料库与程序目录须分开，请为程序选择独立目录。';
  if HasReparseParent(Target) then
    Result := '程序目录不能通过系统联接或符号链接指向其它位置。请选择独立目录。'
  else if DirExists(Target) and (Result = '') then
    if HasReparseDescendant(Target) then
      Result := '程序目录含有链接，无法安全安装或升级。请先检查目录。';
  if UpdateMode and (ManagedApplicationDirectory() = '') then
    Result := '找不到由此安装器管理的原安装。请通过正式安装器修复。';
end;

function NextButtonClick(CurPageID: Integer): Boolean;
var
  Problem: String;
begin
  Result := True;
  if (CurPageID = wpSelectDir) or (Assigned(LibraryPage) and (CurPageID = LibraryPage.ID)) then begin
    LogInstallStage('directory.validate');
    Problem := ValidateDirectory();
    if Problem <> '' then begin
      LogInstallStage('directory.rejected');
      SuppressibleMsgBox(Problem + #13#10 + InstallLogGuidance(), mbError, MB_OK, IDOK);
      Result := False;
    end;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Release: Cardinal;
  UserVersion, MachineVersion: String;
begin
  // Also validates /VERYSILENT /DIR invocations which skip directory UI.
  LogInstallStage('prepare.directory');
  Result := ValidateDirectory();
  if Result <> '' then begin
    LogInstallStage('directory.rejected');
    Result := Result + #13#10 + InstallLogGuidance();
    Exit;
  end;
  // Legacy installations do not participate in the new library lock.
  if (ManagedApplicationDirectory() = '') and not PriorStudioStopped() then begin
    LogInstallStage('directory.rejected');
    Result := '仍有旧版 Studio 正在运行，或无法确认已经退出。请先关闭旧版，再继续安装。';
    Exit;
  end;
  LogInstallStage('prepare.netfx');
  if not RegQueryDWordValue(HKLM32, 'SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full', 'Release', Release) then
    Release := 0;
  if Release < 461808 then begin
    LogInstallStage('runtime.netfx.rejected');
    Result := '需要 .NET Framework 4.7.2 或更高版本。官方 4.8 安装/修复：' + #13#10 +
      'https://dotnet.microsoft.com/en-us/download/dotnet-framework/net48' + #13#10 + InstallLogGuidance();
    Exit;
  end;
  LogInstallStage('prepare.webview2');
  RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', UserVersion);
  RegQueryStringValue(HKLM32, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', MachineVersion);
  if ((UserVersion = '') or (UserVersion = '0.0.0.0')) and
     ((MachineVersion = '') or (MachineVersion = '0.0.0.0')) then begin
    LogInstallStage('runtime.webview2.rejected');
    Result := '需要 Microsoft Edge WebView2 Evergreen Runtime（x64）。官方安装：' + #13#10 +
      'https://developer.microsoft.com/en-us/microsoft-edge/webview2/#download-section' + #13#10 + InstallLogGuidance();
  end else
    LogInstallStage('prepare.complete');
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  case CurStep of
    ssInstall: LogInstallStage('install.files');
    ssPostInstall: begin
      if Assigned(LibraryPage) then begin
        if CompareText(NormalizedDir(Trim(LibraryPage.Values[0])), DefaultLibraryDir()) = 0 then begin
          if RegValueExists(HKCU64, 'Software\Starfie1d1272\DAK Studio', 'UserdataPath') and
             not RegDeleteValue(HKCU64, 'Software\Starfie1d1272\DAK Studio', 'UserdataPath') then
            RaiseException('未能保存默认资料库路径；原资料保留，请修复安装。');
        end else if not RegWriteStringValue(HKCU64, 'Software\Starfie1d1272\DAK Studio',
          'UserdataPath', NormalizedDir(Trim(LibraryPage.Values[0]))) then
          RaiseException('未能保存旧资料库路径；原资料保留，请修复安装。');
      end;
      LogInstallStage('install.complete');
    end;
    ssDone: LogInstallStage('done');
  end;
end;
