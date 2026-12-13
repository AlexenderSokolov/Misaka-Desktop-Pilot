Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "x64.nsh"
!define PRODUCT "Misaka ${APP_VERSION}（未签名内测版）"
!define LOCATION "$LOCALAPPDATA\Programs\Misaka\${SLOT}"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Misaka-${SLOT}"
Name "${PRODUCT}"
OutFile "${OUTPUT}"
InstallDir "${LOCATION}"
ShowInstDetails nevershow
ShowUninstDetails nevershow
!ifdef RELEASE_COMPRESSION
  SetCompressor /SOLID lzma
  SetCompressorDictSize 32
!else
  SetCompressor /SOLID zlib
!endif
BrandingText "Misaka"
Icon "misaka.ico"
UninstallIcon "misaka.ico"
!define MUI_ICON "misaka.ico"
!define MUI_UNICON "misaka.ico"
!define MUI_WELCOMEPAGE_TITLE "安装 Misaka"
!define MUI_WELCOMEPAGE_TEXT "这是仅供内部验证的未签名版本。请先核对来源与安装包摘要。$\r$\n$\r$\n应用仅安装给当前用户。若已有旧版，请先退出 Misaka。新版将安装在独立目录，通过启动检查后再切换快捷方式。$\r$\n$\r$\n安装和卸载都会保留项目及设置。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Misaka.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动 Misaka"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "需要 64 位 Windows。" /SD IDOK
    Abort
  ${EndIf}
  ; Do not allow a command-line directory override to replace arbitrary files.
  StrCpy $INSTDIR "${LOCATION}"
  IfFileExists "$INSTDIR\*.*" 0 +3
    MessageBox MB_ICONSTOP "此构建的目录已存在。请先从 Windows 设置卸载同一构建，再重新安装。项目与设置将保留。" /SD IDOK
    Abort
FunctionEnd

Section "Misaka"
  SetShellVarContext current
  StrCpy $2 41
  ; Extract into a sibling so a power loss cannot reserve the final slot.
  ClearErrors
  CreateDirectory "$LOCALAPPDATA\Programs\Misaka"
  GetTempFileName $1 "$LOCALAPPDATA\Programs\Misaka"
  IfErrors prepareFailed
  Delete "$1"
  IfErrors prepareFailed
  StrCpy $INSTDIR "$1"
  SetOutPath "$INSTDIR"
  IfErrors prepareFailed
  File /r "${PAYLOAD}\*.*"
  IfErrors failed
  DetailPrint "检查本机服务、应用文件和协议版本…"
  StrCpy $2 42
  ClearErrors
  ExecWait '"$INSTDIR\Misaka.exe" --misaka-verify-install' $0
  IfErrors failed
  StrCmp $0 0 passed
  StrCpy $2 43
  failed:
    SetOutPath "$TEMP"
    RMDir /r "$INSTDIR"
  prepareFailed:
    MessageBox MB_ICONSTOP "启动检查未通过。已保留旧版快捷方式、原有设置和项目。请核对安装包来源，关闭旧版后重试。" /SD IDOK
    SetErrorLevel $2
    Abort
  passed:
  StrCpy $2 44
  ClearErrors
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors failed
  SetOutPath "$TEMP"
  ; A process that just exited can leave handles on the staged directory
  ; briefly. Retry only the rename, never a failed verification or overwrite.
  StrCpy $2 45
  StrCpy $3 20
  tryActivate:
  IfFileExists "${LOCATION}\*.*" failed
  ClearErrors
  Rename "$INSTDIR" "${LOCATION}"
  IfErrors 0 activated
  IntOp $3 $3 - 1
  IntCmp $3 0 failed failed
  Sleep 500
  Goto tryActivate
  activated:
  StrCpy $INSTDIR "${LOCATION}"
  SetOutPath "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT} · ${SLOT}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "Luciole Studio"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Misaka.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ; Keep a version-specific launch point for a deliberate rollback.
  CreateDirectory "$SMPROGRAMS\Misaka 历史版本"
  CreateShortCut "$SMPROGRAMS\Misaka 历史版本\Misaka ${APP_VERSION} ${SLOT}.lnk" "$INSTDIR\Misaka.exe"
  CreateShortCut "$SMPROGRAMS\Misaka.lnk" "$INSTDIR\Misaka.exe"
  CreateShortCut "$DESKTOP\Misaka.lnk" "$INSTDIR\Misaka.exe"
  WriteRegStr HKCU "Software\Luciole Studio\Misaka" "Current" "${SLOT}"
SectionEnd

Function un.onInit
  StrCmp $INSTDIR "${LOCATION}" +2
    Abort
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  ClearErrors
  Delete "$INSTDIR\Misaka.exe"
  IfErrors 0 +3
    MessageBox MB_ICONSTOP "请先退出正在运行的 Misaka 再卸载。" /SD IDOK
    Abort
  Delete "$SMPROGRAMS\Misaka 历史版本\Misaka ${APP_VERSION} ${SLOT}.lnk"
  RMDir "$SMPROGRAMS\Misaka 历史版本"
  ReadRegStr $0 HKCU "Software\Luciole Studio\Misaka" "Current"
  StrCmp $0 "${SLOT}" 0 keep
    Delete "$DESKTOP\Misaka.lnk"
    Delete "$SMPROGRAMS\Misaka.lnk"
    DeleteRegValue HKCU "Software\Luciole Studio\Misaka" "Current"
  keep:
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  RMDir /r "$INSTDIR"
SectionEnd
