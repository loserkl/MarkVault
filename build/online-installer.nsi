; MarkVault Windows 在线安装引导程序（NSIS Unicode）
; 流程：优先从 Gitee 国内节点下载双分卷 -> 逐片校验 SHA-256 -> 自动合并并解包 ->
; 校验最终安装程序 SHA-256 -> 拉起正式 MarkVault 安装向导（Gitee 异常时自动回退 GitHub）。
; 由 scripts/build-win-online-installer.mjs 注入编译宏并生成独立 ~300 KB 引导程序。

Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "StdUtils.nsh"

Name "MarkVault ${VERSION} 在线安装程序"
Caption "MarkVault ${VERSION} 在线安装程序"
OutFile "${OUT_FILE}"
BrandingText "MarkVault ${VERSION}"

!define MUI_ICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_ABORTWARNING_TEXT "确定要取消下载并退出 MarkVault 安装程序吗？"
!define MUI_INSTFILESPAGE_FINISHHEADER_TEXT "准备就绪"
!define MUI_INSTFILESPAGE_FINISHHEADER_SUBTEXT "安装包已通过完整性校验。"

ShowInstDetails show
AutoCloseWindow true

!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

VIProductVersion "${VI_VERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "ProductName" "MarkVault"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileDescription" "MarkVault ${VERSION} Windows 在线安装程序"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "CompanyName" "MarkVault"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "LegalCopyright" "MIT License"

; 下载单个文件：优先使用系统默认网络（支持代理与自动重定向），失败自动尝试 /NOPROXY 直连。
; 输入：$R7 = 对话框标题，$R8 = 下载 URL，$R9 = 本地保存路径
; 输出：$R0 = "OK" | "Cancelled" | 错误状态字符串
Function DownloadFile
  ${If} ${Silent}
    inetc::get /SILENT /USERAGENT "MarkVault-Installer/${VERSION} (Mozilla)" /RESUME "" "$R8" "$R9" /END
  ${Else}
    inetc::get /CAPTION "$R7" /CANCELTEXT "取消" /USERAGENT "MarkVault-Installer/${VERSION} (Mozilla)" /RESUME "" "$R8" "$R9" /END
  ${EndIf}
  Pop $R0
  ${If} $R0 == "Cancelled"
    Return
  ${EndIf}
  ${If} $R0 != "OK"
    DetailPrint "默认网络下载失败（$R0），尝试直连模式..."
    ${If} ${Silent}
      inetc::get /SILENT /NOPROXY /USERAGENT "MarkVault-Installer/${VERSION} (Mozilla)" /RESUME "" "$R8" "$R9" /END
    ${Else}
      inetc::get /CAPTION "$R7" /CANCELTEXT "取消" /NOPROXY /USERAGENT "MarkVault-Installer/${VERSION} (Mozilla)" /RESUME "" "$R8" "$R9" /END
    ${EndIf}
    Pop $R0
  ${EndIf}
FunctionEnd

; 校验文件 SHA-256（大小写不敏感比对）
; 输入：$R8 = 本地文件路径，$R9 = 期望的 64 位十六进制 SHA-256
; 输出：$R0 = "OK" | "MISMATCH:<实际值>"
Function VerifySha256
  ${StdUtils.HashFile} $R1 "SHA2-256" "$R8"
  ${If} $R1 == "$R9"
    StrCpy $R0 "OK"
  ${Else}
    StrCpy $R0 "MISMATCH:$R1"
  ${EndIf}
FunctionEnd

Section "Install"
  InitPluginsDir

  start_gitee:
    Delete "$PLUGINSDIR\part1.001"
    Delete "$PLUGINSDIR\part2.002"
    Delete "$PLUGINSDIR\setup.7z"
    RMDir /r "$PLUGINSDIR\unpacked"

    ; 1) 从 Gitee 下载分卷 1
    DetailPrint "正在从国内节点（Gitee）下载安装分卷 1/2（约 ${PART1_MB} MB）..."
    StrCpy $R7 "正在下载 MarkVault ${VERSION}（1/2）"
    StrCpy $R8 "${PART1_URL}"
    StrCpy $R9 "$PLUGINSDIR\part1.001"
    Call DownloadFile
    ${If} $R0 == "Cancelled"
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${If} $R0 != "OK"
      DetailPrint "国内节点分卷 1 下载失败（$R0），自动切换备用通道..."
      Goto try_github_fallback
    ${EndIf}

    DetailPrint "正在校验分卷 1/2 完整性（SHA-256）..."
    StrCpy $R8 "$PLUGINSDIR\part1.001"
    StrCpy $R9 "${PART1_SHA256}"
    Call VerifySha256
    ${If} $R0 != "OK"
      DetailPrint "分卷 1 校验未通过，自动切换备用通道..."
      Delete "$PLUGINSDIR\part1.001"
      Goto try_github_fallback
    ${EndIf}

    ; 2) 从 Gitee 下载分卷 2
    DetailPrint "正在从国内节点（Gitee）下载安装分卷 2/2（约 ${PART2_MB} MB）..."
    StrCpy $R7 "正在下载 MarkVault ${VERSION}（2/2）"
    StrCpy $R8 "${PART2_URL}"
    StrCpy $R9 "$PLUGINSDIR\part2.002"
    Call DownloadFile
    ${If} $R0 == "Cancelled"
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${If} $R0 != "OK"
      DetailPrint "国内节点分卷 2 下载失败（$R0），自动切换备用通道..."
      Goto try_github_fallback
    ${EndIf}

    DetailPrint "正在校验分卷 2/2 完整性（SHA-256）..."
    StrCpy $R8 "$PLUGINSDIR\part2.002"
    StrCpy $R9 "${PART2_SHA256}"
    Call VerifySha256
    ${If} $R0 != "OK"
      DetailPrint "分卷 2 校验未通过，自动切换备用通道..."
      Delete "$PLUGINSDIR\part2.002"
      Goto try_github_fallback
    ${EndIf}

    ; 3) 在 $PLUGINSDIR 内用纯 ASCII 相对文件名二进制合并分卷（免疫中文用户名路径与 AutoRun 干扰）
    DetailPrint "正在自动合并安装分卷..."
    SetOutPath "$PLUGINSDIR"
    nsExec::Exec '"$SYSDIR\cmd.exe" /D /C copy /b /y part1.001+part2.002 setup.7z'
    Pop $R0
    Delete "$PLUGINSDIR\part1.001"
    Delete "$PLUGINSDIR\part2.002"
    ${If} $R0 != 0
      DetailPrint "分卷合并失败（代码 $R0），尝试备用通道..."
      Goto try_github_fallback
    ${EndIf}
    ${IfNot} ${FileExists} "$PLUGINSDIR\setup.7z"
      DetailPrint "合并产物缺失，尝试备用通道..."
      Goto try_github_fallback
    ${EndIf}

    ; 4) 使用 Nsis7z 秒级提取无压缩存储分卷内的正式安装程序
    DetailPrint "正在解包 MarkVault ${VERSION} 正式安装程序..."
    CreateDirectory "$PLUGINSDIR\unpacked"
    SetOutPath "$PLUGINSDIR\unpacked"
    Nsis7z::Extract "$PLUGINSDIR\setup.7z"
    SetOutPath "$PLUGINSDIR"
    Delete "$PLUGINSDIR\setup.7z"

    StrCpy $R6 "$PLUGINSDIR\unpacked\${SETUP_FILENAME}"
    ${If} ${FileExists} "$R6"
      Goto verify_final_setup
    ${EndIf}

    DetailPrint "解包未找到正式安装程序，尝试备用通道..."

  try_github_fallback:
    Delete "$PLUGINSDIR\part1.001"
    Delete "$PLUGINSDIR\part2.002"
    Delete "$PLUGINSDIR\setup.7z"
    RMDir /r "$PLUGINSDIR\unpacked"
    CreateDirectory "$PLUGINSDIR\unpacked"

    DetailPrint "正在从备用通道（GitHub）下载完整安装包..."
    StrCpy $R7 "正在从备用通道下载 MarkVault ${VERSION}"
    StrCpy $R8 "${GITHUB_SETUP_URL}"
    StrCpy $R9 "$PLUGINSDIR\unpacked\${SETUP_FILENAME}"
    Call DownloadFile
    ${If} $R0 == "Cancelled"
      SetErrorLevel 2
      Quit
    ${EndIf}
    ${If} $R0 == "OK"
      StrCpy $R6 "$PLUGINSDIR\unpacked\${SETUP_FILENAME}"
      Goto verify_final_setup
    ${EndIf}

    ${If} ${Silent}
      SetErrorLevel 1
      Quit
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "下载 MarkVault ${VERSION} 安装包失败（状态：$R0）。$\r$\n$\r$\n请检查网络连接后点击「重试」，或前往项目主页手动下载。" IDRETRY start_gitee
    SetErrorLevel 1
    Quit

  verify_final_setup:
    DetailPrint "正在校验正式安装程序（SHA-256）..."
    StrCpy $R8 "$R6"
    StrCpy $R9 "${SETUP_SHA256}"
    Call VerifySha256
    ${If} $R0 != "OK"
      Delete "$R6"
      ${If} ${Silent}
        SetErrorLevel 1
        Quit
      ${EndIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "安装包完整性校验未通过，文件可能在传输中损坏。$\r$\n$\r$\n请点击「重试」重新下载。" IDRETRY start_gitee
      SetErrorLevel 1
      Quit
    ${EndIf}

    DetailPrint "校验通过！正在启动 MarkVault ${VERSION} 安装向导..."
    SetOutPath "$TEMP"
    ${If} ${Silent}
      ${If} $INSTDIR != ""
        ExecWait '"$R6" /S /D=$INSTDIR' $R0
      ${Else}
        ExecWait '"$R6" /S' $R0
      ${EndIf}
    ${Else}
      HideWindow
      ExecWait '"$R6"' $R0
    ${EndIf}

    Delete "$R6"
    RMDir /r "$PLUGINSDIR\unpacked"
    SetErrorLevel $R0
SectionEnd
