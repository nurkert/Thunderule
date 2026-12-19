/** German texts: settings and trust view (protection list, transfer, backups, restrictions, permissions). */
export const deSettings = {
  setTitle: 'Einstellungen',
  setSubtitle: 'Schutzliste, Sicherungen, Export und was das Add-on darf.',
  setNoAccounts: 'Es gibt kein Konto, für das Regeln möglich sind.',

  // Protection list
  setProtTitle: 'Schutzliste',
  setProtIntro:
    'Für Absender auf dieser Liste läuft keine Regel. Technisch ist das ein normaler Thunderbird-Filter ganz oben in der Liste: „Wenn der Absender einer dieser Einträge ist, wende keine weiteren Regeln an“.',
  setProtConsequence:
    'Das gilt für alle Regeln unter der Schutzliste, auch für solche, die nur ein Schlagwort setzen. Die Schutzliste wirkt auch ohne Thunderule weiter.',
  setProtEmpty:
    'Noch niemand geschützt. Trage zum Beispiel einen Kunden (anna@kunde.example), deine Bank (@meinebank.example) oder deine Steuerberaterin (@steuer-mueller.example) ein.',
  setProtLabel: 'Absender oder Domain schützen',
  setProtPlaceholder: 'anna@kunde.example oder @kunde.example',
  setProtAdd: 'Hinzufügen',
  setProtFormat: 'Eine Adresse oder eine Domain mit @ davor. Mit Enter hinzufügen.',
  setProtErrEmpty: 'Trage eine Adresse oder Domain ein.',
  setProtErrDuplicate: '„{entry}“ steht schon auf der Liste.',
  setProtCount_one: '{count} Eintrag',
  setProtCount_other: '{count} Einträge',
  setProtListLabel: 'Geschützte Absender',
  setProtRemove: '{entry} entfernen',
  setProtRemoved: '„{entry}“ von der Schutzliste entfernt.',
  setProtAdded: '„{entry}“ geschützt.',
  setProtWarnDisabled: 'Die Schutzliste ist ausgeschaltet. Im Moment schützt sie niemanden.',
  setProtWarnMoved:
    'Die Schutzliste steht nicht mehr ganz oben. Regeln davor können diese Absender noch treffen.',
  setProtFix: 'Reparieren',
  setProtFixed: 'Schutzliste repariert und nach oben gesetzt.',

  // Export / import
  setTransTitle: 'Regeln sichern und übertragen',
  setTransIntro:
    'Exportiere die Regeln eines Kontos als lesbare Datei, um sie aufzuheben oder in ein anderes Konto oder auf einen anderen Rechner zu bringen. Die Datei bleibt bei dir.',
  setExport: 'Regeln exportieren',
  setExportDone_one: '{count} Regel exportiert.',
  setExportDone_other: '{count} Regeln exportiert.',
  setExportSkipped:
    'Nicht exportiert, weil Thunderule sie nicht vollständig abbilden kann: {names}',
  setExportEmpty: 'In diesem Konto gibt es keine Regeln zum Exportieren.',
  setImportLabel: 'Regeln importieren (.json)',
  setImportHint:
    'Importierte Regeln kommen ans Ende der Liste. Bestehende Regeln werden nie überschrieben.',
  setImportReading: 'Lese Datei …',
  setImportErr_notJson:
    'Die Datei lässt sich nicht lesen. Wähle eine Datei, die Thunderule exportiert hat.',
  setImportErr_wrongFormat: 'Die Datei stammt nicht von Thunderule oder ist beschädigt.',
  setImportErr_newerVersion:
    'Die Datei wurde mit einer neueren Version von Thunderule erstellt. Aktualisiere das Add-on und versuche es noch einmal.',
  setImportErr_invalidRule:
    'Die Datei enthält eine ungültige Regel. Exportiere sie neu aus Thunderule.',
  setImportErr_noAccountMatch:
    'Die Datei enthält Regeln mehrerer Konten, aber keine für dieses Konto. Importiere sie in das Konto mit demselben Namen.',
  setExportAll: 'Alle Konten exportieren',
  setImportErr_other: 'Die Datei konnte nicht gelesen werden: {detail}',
  setImportSummary_one: '{file}: {count} Regel gefunden. Es ist noch nichts importiert.',
  setImportSummary_other: '{file}: {count} Regeln gefunden. Es ist noch nichts importiert.',
  setImportNone: '{file} enthält keine Regeln.',
  setImportRenamed:
    'Diese Namen gibt es schon. Die Regeln werden unter neuem Namen importiert: {names}',
  setImportMissing:
    'Diese Regeln verweisen auf Ordner, die es in diesem Konto nicht gibt. Sie werden deaktiviert importiert: {names}',
  setImportConfirm_one: '{count} Regel importieren',
  setImportConfirm_other: '{count} Regeln importieren',
  setImportDone: '{ok} importiert, {failed} fehlgeschlagen.',
  setImportFailedItem: '{name}: {reason}',
  setImportToast_one: '{count} Regel importiert.',
  setImportToast_other: '{count} Regeln importiert.',

  // Backups
  setBackTitle: 'Sicherungen',
  setBackIntro:
    'Thunderule kopiert die Regeldatei von Thunderbird einmal nach jedem Start von Thunderbird, vor der ersten Änderung, und behält die neuesten 20 Kopien. Spätere Änderungen derselben Sitzung sind darin nicht enthalten: Lege vor größeren Umbauten selbst eine Sicherung an.',
  setBackFolder: 'Ordner der Sicherungen',
  setBackCreate: 'Jetzt sichern',
  setBackCreated: 'Sicherung angelegt.',
  setBackNothing: 'Es gibt noch keine Regeldatei, die gesichert werden könnte.',
  setBackLoading: 'Lade Sicherungen …',
  setBackEmpty: 'Noch keine Sicherungen. Sie entstehen vor der ersten Änderung.',
  setBackLoadError: 'Die Sicherungen konnten nicht gelesen werden: {detail}',
  setBackRetry: 'Erneut laden',
  setBackListLabel: 'Vorhandene Sicherungen',
  setBackRestore: 'Wiederherstellen',
  setBackRestoreTitle: 'Sicherung vom {date} wiederherstellen?',
  setBackRestoreBody:
    'Alle Regeln des Kontos „{account}“ werden durch die Regeln dieser Sicherung ersetzt. Vorher wird der aktuelle Stand automatisch gesichert, du kannst also zurück.',
  setBackRestored: 'Sicherung vom {date} wiederhergestellt.',
  setBackSize: '{size}',

  // Restrictions
  setLockTitle: 'Sperren',
  setLockIntro:
    'Sperren verhindern, dass versehentlich gefährliche Aktionen in Regeln landen. Bereits vorhandene Regeln bleiben unverändert.',
  setLockDelete: 'Aktion „Löschen“ sperren',
  setLockDeleteHint: 'Keine Regel kann diese Aktion mehr neu bekommen.',
  setLockForward: 'Aktion „Weiterleiten“ sperren',
  setLockForwardHint: 'Keine Regel kann diese Aktion mehr neu bekommen.',
  setLockForced: 'Die Organisation hat diese Einstellung festgelegt.',
  setLockAdmin:
    'Administratoren können beide Sperren über die verwaltete Speicherrichtlinie von Thunderbird erzwingen. Das Add-on heißt dort thunderule@nurkert.github.io, die Schlüssel sind lockDelete und lockForward.',

  // Permissions and trust
  setTrustTitle: 'Berechtigungen und Vertrauen',
  setTrustIntro: 'Das darf Thunderule, und wofür es das braucht.',
  setPermLabel: 'Berechtigungen',
  setPerm_accountsRead: 'Konten und Ordner lesen.',
  setPerm_accountsFolders: 'Zielordner anlegen, wenn du es verlangst.',
  setPerm_messagesRead:
    'Mails lesen (Absender, Betreff, Header und Text), um Treffer und Gemeinsamkeiten zu zeigen.',
  setPerm_messagesTagsList: 'Die Liste deiner Schlagwörter lesen.',
  setPerm_storage:
    'Einstellungen, Ablaufdaten und Ausführungen von Hand auf diesem Rechner speichern.',
  setPerm_menus: 'Den Eintrag im Rechtsklick-Menü bereitstellen.',
  setPerm_alarms: 'Prüfen, ob temporäre Regeln abgelaufen sind.',
  setPerm_experiment: 'Experiment-Schnittstelle (siehe unten).',
  setExpTitle: 'Zur Experiment-Schnittstelle',
  setExpBody:
    'Thunderbird hat keine offizielle Schnittstelle für Regeln. Deshalb bringt Thunderule ein eigenes Modul mit erweiterten Rechten mit (src/experiment/api.js, eine lesbare Datei). Solche Module laufen mit denselben Rechten wie Thunderbird selbst: Technisch könnte es alle Mails aller Konten lesen, unabhängig von den Berechtigungen oben. Thunderbird weist bei der Installation darauf hin.',
  setExpUse:
    'Das Modul liest und schreibt Regeln, berechnet Vorschauen, führt Regeln aus, liest das Protokoll von Thunderbird und legt Sicherungen an. Im Quelltext ist es eine einzige Datei (experiment/api.js).',
  setNetTitle: 'Netzwerk und Daten',
  setNetBody:
    'Die Seiten und das Hintergrundskript des Add-ons können laut Content Security Policy keine Verbindung aufbauen. Für das Modul mit erweiterten Rechten gilt diese Sperre nicht: Dass es keine Verbindung öffnet, lässt sich nur im Quelltext prüfen (src/experiment/api.js enthält keinen Netzwerkaufruf). Es gibt keine Telemetrie. Regeln liegen in Thunderbirds Regeldatei, Sicherungen im Profilordner unter thunderule-backups, Einstellungen, Ablaufdaten und der Verlauf der Ausführungen im lokalen Speicher des Add-ons.',
  setVersion: 'Version {version}',
  setSource: 'Quelltext',
  setSourceText: 'github.com/nurkert/Thunderule',

  // Hints
  setHintsTitle: 'Hinweise',
  setHintsBody: 'Einmal weggeklickte Hinweise und die Willkommensseite wieder anzeigen.',
  setHintsReset: 'Hinweise wieder anzeigen',
  setHintsDone: 'Die Hinweise werden wieder angezeigt.',
} as const;
