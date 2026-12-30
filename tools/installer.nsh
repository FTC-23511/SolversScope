; Added to SolversScope's Windows installer. An installer can't be over 2 GB, so Ask's model is published in two pieces
; beside it. They are joined into the folder the app reads it from, which updates and uninstalling leave alone.
!macro customInstall
  ; The model of versions up to 1.3.1, which this one can't use
  Delete "$APPDATA\SolversScope\ask\gemma-4-e2b.gguf"
  RMDir "$APPDATA\SolversScope\ask"
  ${If} ${FileExists} "$EXEDIR\SolversScope-Windows-model.part1"
  ${AndIf} ${FileExists} "$EXEDIR\SolversScope-Windows-model.part2"
    CreateDirectory "$APPDATA\SolversScope\SolversScope"
    DetailPrint "Installing the Ask model (3 GB)..."
    nsExec::Exec '"$SYSDIR\cmd.exe" /c copy /b /y "$EXEDIR\SolversScope-Windows-model.part1"+"$EXEDIR\SolversScope-Windows-model.part2" "$APPDATA\SolversScope\SolversScope\SolversScope.gguf"'
    Pop $0
    ${If} $0 != "0"
      Delete "$APPDATA\SolversScope\SolversScope\SolversScope.gguf"
      MessageBox MB_OK|MB_ICONEXCLAMATION "SolversScope is installed, but the model for its Ask tab could not be copied. Check that 4 GB of disk space is free.$\r$\n$\r$\nThen open the Ask tab, press Choose the model file and choose either SolversScope-Windows-model file." /SD IDOK
    ${EndIf}
  ${ElseIfNot} ${FileExists} "$APPDATA\SolversScope\SolversScope\SolversScope.gguf"
    MessageBox MB_OK|MB_ICONEXCLAMATION "SolversScope is being installed without the model for its Ask tab.$\r$\n$\r$\nTo include it, download both SolversScope-Windows-model files into one folder. Then open the Ask tab, press Choose the model file and choose either one." /SD IDOK
  ${EndIf}
!macroend
