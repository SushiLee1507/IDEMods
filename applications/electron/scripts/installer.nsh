; Texto y limpieza propios del desinstalador de IDEMods.

!ifdef BUILD_UNINSTALLER

LangString idemodsRemoveData 1033 "Also delete the Java, Minecraft cache and settings that IDEMods downloaded?$\r$\n$\r$\nYour mods are not touched: they stay in the folder where you created them."
LangString idemodsRemoveData 3082 "¿Borrar también el Java, la caché de Minecraft y los ajustes que descargó IDEMods?$\r$\n$\r$\nTus mods no se tocan: siguen en la carpeta donde los creaste."

Var idemodsDeleteData

; Cierra los programas que se ejecutan desde una carpeta. La ruta va en una variable de
; entorno para que no importe si contiene apóstrofos. Se usa Win32_Process porque este
; desinstalador es de 32 bits y Get-Process no le da la ruta de los procesos de 64.
!macro idemodsCloseProcesses FOLDER
  System::Call 'Kernel32::SetEnvironmentVariable(t "IDEMODS_DIR", t "${FOLDER}")i'
  nsExec::Exec `powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:IDEMODS_DIR, 'OrdinalIgnoreCase') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force }"`
  Pop $0
  Sleep 500
!macroend

; Se pregunta al empezar: después, este tipo de desinstalador trabaja en silencio y
; Windows contestaría por el usuario. Con /S (también al actualizar) no se borra nada.
!macro customUnInit
  StrCpy $idemodsDeleteData "0"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/S" $R1
  ${If} ${Errors}
  ${AndIfNot} ${isUpdated}
    SetSilent normal
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(idemodsRemoveData)" IDNO +2
      StrCpy $idemodsDeleteData "1"
    SetSilent silent
  ${EndIf}
!macroend

!macro customUnInstall
  ; El Java del editor tarda un rato en cerrarse tras IDEMods y bloquearía sus archivos,
  ; tanto al desinstalar como al actualizar.
  !insertmacro idemodsCloseProcesses "$INSTDIR\resources\"

  ${If} $idemodsDeleteData == "1"
    ; Solo si la carpeta es de IDEMods (lleva su marca).
    ${If} ${FileExists} "$LOCALAPPDATA\IDEMods\.idemods-home"
      ; Gradle deja procesos en espera que bloquearían el borrado.
      !insertmacro idemodsCloseProcesses "$LOCALAPPDATA\IDEMods\"
      RMDir /r "$LOCALAPPDATA\IDEMods"
    ${EndIf}
    RMDir /r "$PROFILE\.idemods"
    RMDir /r "$APPDATA\IDEMods"
  ${EndIf}
  ${IfNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\idemods"
  ${EndIf}
!macroend

!endif
