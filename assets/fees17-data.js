/* Reference PDFs and scope are documented in QUELLEN-0.17.md. */
globalThis.RefProSeasonFees = (() => {
  const sources = {
    DEB: {source: 'https://www.deb-online.de/downloadportal/', version: 'Juli 2026'},
    BEV: {source: 'https://www.bev-eissport.de/', version: 'Anlage E vom 12.09.2026 · DFBst 28.10.2026'}
  };
  const rows = [];
  function add(org, section, label, phase, rates) {
    for (const [system, h, l = null] of rates) {
      rows.push({...sources[org], sourceNote: section, label: org + ' ' + label, phase, season: '2026/27',
        from: '2026-07-01', to: '2027-06-30', system, h, l, verified: true});
    }
  }

  add('DEB', 'Abschnitt 2.1, S. 4', 'Oberliga Hauptrunde', 'hauptrunde', [[4, 315, 230]]);
  add('DEB', 'Abschnitt 2.1, S. 4', 'Oberliga Playoffs', 'playoffs', [[4, 340, 250]]);
  add('DEB', 'Abschnitt 2.1, S. 4', 'Oberliga Pre-Playoffs', 'pre-playoffs', [[4, 340, 250]]);
  add('DEB', 'Abschnitte 3.1 und 3.5, S. 5', 'DFEL', 'alle', [[4, 165, 120], [3, 165, 120], [2, 165]]);
  add('DEB', 'Abschnitt 4.1, S. 6 und 4.5, S. 7', 'DNL Division 1', 'alle', [[4, 185, 155], [3, 260, 155], [2, 270]]);
  add('DEB', 'Abschnitt 4.1, S. 6 und 4.5, S. 7', 'DNL Division 2', 'alle', [[4, 160, 135], [3, 240, 135], [2, 250]]);
  add('DEB', 'Abschnitt 4.1, S. 6 und 4.5, S. 7', 'DNL Division 3', 'alle', [[4, 120, 85], [3, 160, 85], [2, 170]]);
  add('DEB', 'Abschnitt 4.1, S. 6', 'U17 regulär', 'alle', [[3, 110, 80], [2, 125]]);
  add('DEB', 'Abschnitt 4.1, S. 6', 'U17 Meisterrunde (Playoff ab HF)', 'playoffs-ab-hf', [[4, 145, 100], [3, 160, 100]]);
  add('DEB', 'Abschnitt 4.1, S. 6', 'U15 Endturnier', 'endturnier', [[3, 150, 110]]);

  const bev = (label, phase, rates, systems = '') =>
    add('BEV', systems ? 'Anlage E, S. 1 · ' + systems : 'Anlage E, S. 1', label, phase, rates);
  bev('Bayernliga Senioren Hauptrunde', 'hauptrunde', [[3, 260, 160], [4, 220, 160]]);
  bev('Bayernliga Senioren Abstiegsrunde', 'abstiegsrunde', [[4, 220, 160]]);
  bev('Bayernliga Senioren Pre-Playoffs', 'pre-playoffs', [[4, 250, 200]]);
  bev('Bayernliga Senioren Playoffs', 'playoffs', [[4, 250, 200]]);
  bev('Bayernliga Senioren Playdowns', 'playdowns', [[4, 250, 200]]);
  bev('Bayernliga Frauen', 'regulär', [[2, 100]], 'DFBst 3.3.3 Abs. 5, S. 41: je SR');
  bev('Bayernliga Frauen Playoffs', 'playoffs', [[3, 150, 100], [4, 110, 100]]);
  bev('Bayernliga Frauen Playdowns', 'playdowns', [[3, 150, 100], [4, 110, 100]]);
  bev('Landesliga Senioren', 'regulär', [[3, 180, 120], [4, 110, 100], [2, 150]], 'DFBst 3.3.3, S. 41: bei zwei Schiedsrichtern je SR');
  bev('Landesliga Senioren Playoffs', 'playoffs', [[3, 180, 120], [4, 110, 100]], 'DFBst 3.3.3 Abs. 3a, S. 41');
  bev('Landesliga Frauen', 'regulär', [[2, 100]], 'DFBst 3.3.3 Abs. 5, S. 41: je SR');
  bev('Landesliga Frauen Playoffs', 'playoffs', [[3, 150, 100], [4, 100, 100]]);
  bev('Bezirksliga Senioren', 'regulär', [[2, 120], [3, 150, 100], [4, 110, 100]], 'DFBst 3.3.3 Abs. 5, S. 41: bei zwei Schiedsrichtern je SR');
  bev('Bezirksliga Pokal', 'pokal', [[2, 120], [3, 150, 100], [4, 110, 100]], 'bei zwei Schiedsrichtern je SR');
  bev('U20 Bayernliga Meisterrunde', 'meisterrunde', [[3, 140, 100], [4, 90, 90]]);
  bev('U20 regulär', 'alle', [[2, 100]], 'je SR');
  bev('U17', 'alle', [[2, 95]], 'je SR');
  bev('U15', 'alle', [[2, 80]], 'je SR');
  bev('U13', 'alle', [[2, 70]], 'je SR');
  bev('U11', 'alle', [[1, 70]], 'je SR');

  return {edition: '2026/27-deb-juli-bev-2810', rows};
})();
