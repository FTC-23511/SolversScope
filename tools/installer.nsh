; Added to SolversScope's Windows installer. An installer can't be over 2 GB, so Ask's model is published in two pieces
; beside it. They are joined into the folder the app reads it from, which updates and uninstalling leave alone.
!macro customInstall
  ${If} ${FileExists} "$EXEDIR\SolversScope-Windows-model.part1"
  ${AndIf} ${FileExists} "$EXEDIR\SolversScope-Windows-model.part2"
    CreateDirectory "$APPDATA\SolversScope\ask"
    DetailPrint "Installing the Ask model (3.3 GB)..."
    nsExec::Exec '"$SYSDIR\cmd.exe" /c copy /b /y "$EXEDIR\SolversScope-Windows-model.part1"+"$EXEDIR\SolversScope-Windows-model.part2" "$APPDATA\SolversScope\ask\gemma-4-e2b.gguf"'
    Pop $0
  ${ElseIfNot} ${FileExists} "$APPDATA\SolversScope\ask\gemma-4-e2b.gguf"
    MessageBox MB_OK|MB_ICONEXCLAMATION "SolversScope is being installed without the model for its Ask tab.$\r$\n$\r$\nTo include it, download both SolversScope-Windows-model files into the same folder as this installer and run it again." /SD IDOK
  ${EndIf}
!macroend
