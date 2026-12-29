Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"

!ifdef PACKAGE_URL
  !addplugindir /x86-unicode "${PACKAGE_PLUGINS}"
!endif

!define PRODUCT "Slime Diagnostics"
; Keep the existing registry keys and mutex so upgrades find older releases.
!define PRODUCT_EXE "${PRODUCT}.exe"
!define APP_KEY "Software\dev.slimevr.SlimeVR.Beginner\NsisInstaller"
!define ARP_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\SlimeVRDiagnostics"
!define WIX_KEY "Software\dev.slimevr.SlimeVR.Beginner\DiagnosticsInstaller"

Name "${PRODUCT}"
OutFile "${OUTPUT_EXE}"
InstallDir "$LOCALAPPDATA\Programs\Slime-Diagnostics"
BrandingText "${PRODUCT}"
VIProductVersion "${APP_VERSION}.0"

!define MUI_ICON "${APP_ICON}"
!define MUI_UNICON "${APP_ICON}"
!define MUI_ABORTWARNING

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${APP_LICENSE}"
!define MUI_PAGE_CUSTOMFUNCTION_PRE UseExistingDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"

VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductName" "${PRODUCT}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileDescription" "${PRODUCT} Setup"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "CompanyName" "Slime Diagnostics Community"
VIAddVersionKey /LANG=${LANG_ENGLISH} "LegalCopyright" "Slime Diagnostics Community and SlimeVR Contributors"

LangString NeedsX64 ${LANG_ENGLISH} "This installer requires x64 Windows."
LangString NeedsX64 ${LANG_SIMPCHINESE} "此安装包需要 x64 Windows。"
LangString Busy ${LANG_ENGLISH} "Another installer or uninstaller is already running."
LangString Busy ${LANG_SIMPCHINESE} "另一个安装或卸载程序正在运行。"
LangString AppOpen ${LANG_ENGLISH} "Program files are still in use. Exit SteamVR, quit Slime Diagnostics from the tray, wait for its service to exit, and close any program using Uninstall.exe before retrying."
LangString AppOpen ${LANG_SIMPCHINESE} "程序文件仍被占用。请退出 SteamVR，从托盘退出 Slime Diagnostics，等待后台服务结束，并关闭占用 Uninstall.exe 的程序后重试。"
LangString CheckLaunchFailed ${LANG_ENGLISH} "Could not extract or start DiagnosticsFileCheck.exe. Check temporary folder permissions and security software alerts. The operation has stopped."
LangString CheckLaunchFailed ${LANG_SIMPCHINESE} "无法释放或运行文件占用检查工具 DiagnosticsFileCheck.exe。请检查临时目录权限和安全软件的拦截记录。本次操作已停止。"
LangString CheckFailed ${LANG_ENGLISH} "Program file check failed. Check folder permissions, read-only attributes and security software alerts. Error $0."
LangString CheckFailed ${LANG_SIMPCHINESE} "程序文件检查未通过。请检查安装目录权限、文件只读属性和安全软件的拦截记录。错误码 $0。"
LangString WixUpgrade ${LANG_ENGLISH} "A WiX installation was found. Use the WiX upgrade package or the standalone MSI matching the original installation."
LangString WixUpgrade ${LANG_SIMPCHINESE} "检测到旧版 WiX 安装。请使用 WiX 升级包。若原先单独安装了 MSI，请继续使用 MSI。"
LangString InvalidDir ${LANG_ENGLISH} "Select a separate folder for Slime Diagnostics."
LangString InvalidDir ${LANG_SIMPCHINESE} "请为 Slime Diagnostics 选择一个独立目录。"
LangString OldRemovalFailed ${LANG_ENGLISH} "The previous NSIS installation could not be removed. See its uninstall entry in Windows Settings."
LangString OldRemovalFailed ${LANG_SIMPCHINESE} "无法卸载之前的 NSIS 版本，请在 Windows 设置中查看其卸载入口。"
LangString SetupFailed ${LANG_ENGLISH} "The installation could not be completed."
LangString SetupFailed ${LANG_SIMPCHINESE} "安装未能完成。"
LangString RegistrationDenied ${LANG_ENGLISH} "Windows did not allow Setup to write the uninstall entry. Copy the installer to your Downloads folder and try again. The existing installation is unchanged."
LangString RegistrationDenied ${LANG_SIMPCHINESE} "Windows 不允许安装程序写入卸载信息。请把安装包复制到 Windows 的「下载」文件夹再运行。已有安装未改动。"
LangString ShortcutFailed ${LANG_ENGLISH} "Installation succeeded, but the Start menu shortcut could not be created. Open $INSTDIR\${PRODUCT_EXE} to start the app."
LangString ShortcutFailed ${LANG_SIMPCHINESE} "安装成功，但未能创建开始菜单快捷方式。请直接运行 $INSTDIR\${PRODUCT_EXE}。"
LangString RemoveFailed ${LANG_ENGLISH} "Some program files could not be removed. Close the program and retry."
LangString RemoveFailed ${LANG_SIMPCHINESE} "有程序文件无法删除。请关闭软件后重新卸载。"
LangString UninstallerBusy ${LANG_ENGLISH} "Could not remove Uninstall.exe. Close any program using it and check folder permissions. The uninstall entry has been kept so you can retry from Windows Settings."
LangString UninstallerBusy ${LANG_SIMPCHINESE} "无法删除 Uninstall.exe。请关闭占用它的程序并检查目录权限。卸载入口已保留，可从 Windows 设置重试。"
LangString InvalidUninstallDir ${LANG_ENGLISH} "Open the uninstall entry for Slime Diagnostics in Windows Settings."
LangString InvalidUninstallDir ${LANG_SIMPCHINESE} "请从 Windows 设置打开 Slime Diagnostics 的卸载入口。"
!ifdef PACKAGE_URL
  LangString Downloading ${LANG_ENGLISH} "Downloading Slime Diagnostics"
  LangString Downloading ${LANG_SIMPCHINESE} "正在下载 Slime Diagnostics"
  LangString DownloadFailed ${LANG_ENGLISH} "Could not download the application package."
  LangString DownloadFailed ${LANG_SIMPCHINESE} "未能下载程序文件包。"
  LangString BadDownload ${LANG_ENGLISH} "The downloaded package did not match the version in this installer."
  LangString BadDownload ${LANG_SIMPCHINESE} "下载的文件与此安装包指定的版本不符。"
!endif

Var ExistingDir
Var IsUpgrade
Var MutexHandle

!macro ReadUserLanguage
  System::Call 'kernel32::GetUserDefaultUILanguage() i.r0'
  IntOp $0 $0 & 0x3ff
  ${If} $0 == 4
    StrCpy $LANGUAGE ${LANG_SIMPCHINESE}
  ${EndIf}
!macroend

!macro LockInstaller
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\SlimeVRDiagnosticsSetup") p.s ?e'
  Pop $0
  Pop $MutexHandle
  ${If} $0 == 183
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(Busy)" /SD IDOK
    SetErrorLevel 1618
    Abort
  ${EndIf}
!macroend

; Check only the selected installation, including hidden windows and Java
; still shutting down after the tray disappeared. No process is terminated.
!macro CheckProgramFiles
  InitPluginsDir
  ClearErrors
  StrCpy $0 -1
  File /oname=$PLUGINSDIR\DiagnosticsFileCheck.exe "${FILE_CHECK}"
  ${IfNot} ${Errors}
    ExecWait '"$PLUGINSDIR\DiagnosticsFileCheck.exe" "$INSTDIR\."' $0
    ${If} ${Errors}
      StrCpy $0 -1
    ${EndIf}
  ${EndIf}
  ${If} $0 == -1
    MessageBox MB_OK|MB_ICONSTOP "$(CheckLaunchFailed)" /SD IDOK
    SetErrorLevel 1603
    Abort
  ${ElseIf} $0 == 32
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(AppOpen)" /SD IDOK
    SetErrorLevel 1602
    Abort
  ${ElseIf} $0 != 0
    MessageBox MB_OK|MB_ICONSTOP "$(CheckFailed)" /SD IDOK
    SetErrorLevel 1603
    Abort
  ${EndIf}
!macroend

Function .onInit
  SetRegView 64
  SetShellVarContext current
  !insertmacro ReadUserLanguage
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "$(NeedsX64)" /SD IDOK
    SetErrorLevel 1633
    Abort
  ${EndIf}
  !insertmacro LockInstaller
  ReadRegStr $ExistingDir HKCU "${APP_KEY}" "InstallPath"
  ${If} $ExistingDir != ""
    StrCpy $INSTDIR $ExistingDir
  ${Else}
    ReadRegStr $1 HKCU "${WIX_KEY}" "InstallPath"
    ${If} $1 != ""
    ${AndIf} ${FileExists} "$1\resources\app.asar"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(WixUpgrade)" /SD IDOK
      SetErrorLevel 1638
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

Function UseExistingDirectory
  ${If} $ExistingDir != ""
    Abort
  ${EndIf}
FunctionEnd

Function ValidateDirectory
  GetFullPathName $0 "$INSTDIR\."
  GetFullPathName $1 "$LOCALAPPDATA\."
  ${If} $0 == $1
  ${OrIf} ${FileExists} "$INSTDIR\slimevr.exe"
    Goto invalidDirectory
  ${EndIf}

  GetFullPathName $1 "$INSTDIR\.."
  ${If} $0 == $1
    Goto invalidDirectory
  ${EndIf}

  ReadRegStr $1 HKCU "${WIX_KEY}" "InstallPath"
  ${If} $1 != ""
    GetFullPathName $1 "$1\."
    ${If} $0 == $1
      Goto invalidDirectory
    ${EndIf}
  ${EndIf}
  Return

invalidDirectory:
  IfSilent 0 +3
  DetailPrint "$(InvalidDir)"
  SetErrorLevel 87
  Abort
FunctionEnd

Function .onVerifyInstDir
  Call ValidateDirectory
FunctionEnd

; Some launch locations restrict HKCU writes even when the target folder is writable.
; Check before extracting files or invoking an existing uninstaller.
Function CheckRegistrationAccess
  System::Call 'kernel32::GetCurrentProcessId() i.r0'
  System::Call 'kernel32::GetTickCount() i.r1'
  StrCpy $2 "Software\Microsoft\Windows\CurrentVersion\Uninstall\SlimeVRDiagnostics-Probe-$0-$1"
  ClearErrors
  WriteRegStr HKCU "$2" "Probe" "1"
  IfErrors registrationDenied
  DeleteRegKey HKCU "$2"
  IfErrors registrationDenied
  Return
registrationDenied:
  MessageBox MB_OK|MB_ICONSTOP "$(RegistrationDenied)" /SD IDOK
  SetErrorLevel 5
  Abort
FunctionEnd

; Use the same per-user registration logic as desktop startup. No SteamVR
; installation or a missing runtime must not prevent standalone diagnostics.
!macro SteamVRDriver operation
  ; As in the desktop launcher, ignore system JVM overrides in this process only.
  System::Call 'kernel32::SetEnvironmentVariableW(w "_JAVA_OPTIONS", p 0)'
  System::Call 'kernel32::SetEnvironmentVariableW(w "JAVA_TOOL_OPTIONS", p 0)'
  System::Call 'kernel32::SetEnvironmentVariableW(w "JDK_JAVA_OPTIONS", p 0)'
  System::Call 'kernel32::SetEnvironmentVariableW(w "CLASSPATH", p 0)'
  nsExec::ExecToLog /TIMEOUT=15000 '"$INSTDIR\resources\jre\bin\java.exe" -jar "$INSTDIR\resources\slimevr.jar" ${operation}'
  Pop $0
  DetailPrint "SteamVR ${operation} ($0)"
  ClearErrors
!macroend

Section "Install"
  Call ValidateDirectory
  Call CheckRegistrationAccess

  !ifdef PACKAGE_URL
    ; Avoid downloading an upgrade while the current installation is in use.
    ; Always check again before replacing files, even after a successful download.
    ${If} $ExistingDir != ""
      !insertmacro CheckProgramFiles
    ${EndIf}
    InitPluginsDir
    DetailPrint "$(Downloading)"
    inetc::get /CAPTION "$(Downloading)" "${PACKAGE_URL}" "$PLUGINSDIR\application.zip" /END
    Pop $0
    ${If} $0 != "OK"
      MessageBox MB_OK|MB_ICONSTOP "$(DownloadFailed)$\n$0" /SD IDOK
      SetErrorLevel 1603
      Abort
    ${EndIf}

    Push "SHA2-256"
    Push "$PLUGINSDIR\application.zip"
    StdUtils::HashFile
    Pop $0
    ${If} $0 != "${PACKAGE_HASH}"
      MessageBox MB_OK|MB_ICONSTOP "$(BadDownload)" /SD IDOK
      SetErrorLevel 1603
      Abort
    ${EndIf}
  !endif

  !insertmacro CheckProgramFiles
  ${If} $ExistingDir != ""
    ; _?= keeps ExecWait synchronous but disables NSIS self-copy. Run a private
    ; copy so the installed Uninstall.exe can be checked and removed normally.
    ClearErrors
    CopyFiles /SILENT "$ExistingDir\Uninstall.exe" "$PLUGINSDIR"
    IfErrors oldRemovalFailed
    ExecWait '"$PLUGINSDIR\Uninstall.exe" /S /NSISUpgrade _?=$ExistingDir' $0
    IfErrors oldRemovalFailed
    StrCmp $0 0 0 oldRemovalFailed
    ReadRegStr $1 HKCU "${APP_KEY}" "InstallPath"
    StrCmp $1 "" 0 oldRemovalFailed
    IfFileExists "$ExistingDir\Uninstall.exe" oldRemovalFailed oldRemovalDone
oldRemovalFailed:
    MessageBox MB_OK|MB_ICONSTOP "$(OldRemovalFailed)" /SD IDOK
    SetErrorLevel 1603
    Abort
oldRemovalDone:
  ${EndIf}

  ClearErrors
  SetOutPath "$INSTDIR"
  !ifdef PACKAGE_URL
    nsisunz::Unzip "$PLUGINSDIR\application.zip" "$INSTDIR"
    Pop $0
    ${If} $0 != "success"
      MessageBox MB_OK|MB_ICONSTOP "$(SetupFailed)$\n$0" /SD IDOK
      SetErrorLevel 1603
      Abort
    ${EndIf}
  !else
    File /r "${APP_FILES}\*"
  !endif
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "$(SetupFailed)" /SD IDOK
    SetErrorLevel 1603
    Abort
  ${EndIf}

  WriteRegStr HKCU "${APP_KEY}" "InstallPath" "$INSTDIR"
  WriteRegStr HKCU "${ARP_KEY}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${ARP_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${ARP_KEY}" "Publisher" "Slime Diagnostics Community"
  WriteRegStr HKCU "${ARP_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP_KEY}" "DisplayIcon" "$INSTDIR\${PRODUCT_EXE}"
  WriteRegStr HKCU "${ARP_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "${ARP_KEY}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  WriteRegDWORD HKCU "${ARP_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP_KEY}" "NoRepair" 1
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "$(SetupFailed)" /SD IDOK
    SetErrorLevel 1603
    Abort
  ${EndIf}

  !insertmacro SteamVRDriver "--install"
  ; A missing shortcut must not leave the application without an uninstall entry.
  ClearErrors
  CreateShortcut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\${PRODUCT_EXE}" "" "$INSTDIR\${PRODUCT_EXE}" 0
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(ShortcutFailed)" /SD IDOK
  ${Else}
    WriteRegDWORD HKCU "${APP_KEY}" "StartMenuShortcut" 1
  ${EndIf}
  ClearErrors
SectionEnd

Function un.onInit
  SetRegView 64
  SetShellVarContext current
  !insertmacro ReadUserLanguage
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/NSISUpgrade" $1
  ${If} ${Errors}
    !insertmacro LockInstaller
  ${Else}
    StrCpy $IsUpgrade 1
  ${EndIf}

  ReadRegStr $0 HKCU "${APP_KEY}" "InstallPath"
  ${If} $0 == ""
    Goto invalidUninstallDir
  ${EndIf}
  GetFullPathName $0 "$0\."
  GetFullPathName $1 "$INSTDIR\."
  ${If} $0 == $1
    Return
  ${EndIf}

invalidUninstallDir:
  MessageBox MB_OK|MB_ICONSTOP "$(InvalidUninstallDir)" /SD IDOK
  SetErrorLevel 1603
  Abort
FunctionEnd

!macro DeleteInstalledFile relativePath
  IfFileExists "$INSTDIR\${relativePath}" 0 +2
  Delete "$INSTDIR\${relativePath}"
!macroend

Section "Uninstall"
  SetOutPath "$TEMP"
  !insertmacro CheckProgramFiles
  ${If} $IsUpgrade != 1
    !insertmacro SteamVRDriver "--remove-bundled-driver"
  ${EndIf}
  ClearErrors
  !include "${UNINSTALL_FILES}"
  ${If} ${Errors}
    MessageBox MB_OK|MB_ICONSTOP "$(RemoveFailed)" /SD IDOK
    SetErrorLevel 1603
    Abort
  ${EndIf}
  !include "${UNINSTALL_DIRS}"
  ; Another process can take the file after preflight. Keep both registry
  ; keys and the shortcut on failure so the user can run this uninstaller again.
  ClearErrors
  Delete "$INSTDIR\Uninstall.exe"
  IfErrors uninstallerRemovalFailed
  IfFileExists "$INSTDIR\Uninstall.exe" uninstallerRemovalFailed uninstallerRemoved
uninstallerRemovalFailed:
  MessageBox MB_OK|MB_ICONSTOP "$(UninstallerBusy)" /SD IDOK
  SetErrorLevel 1603
  Abort

uninstallerRemoved:
  ReadRegDWORD $0 HKCU "${APP_KEY}" "StartMenuShortcut"
  ${If} $0 == 1
    Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  ${EndIf}
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${ARP_KEY}"
  DeleteRegKey HKCU "${APP_KEY}"
SectionEnd
