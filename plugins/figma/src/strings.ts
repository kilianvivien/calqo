const en = {
  intro:
    'Calqo runs on your own device, so designs travel as files. Nothing is uploaded.',
  toCalqo: 'To Calqo',
  none: 'Select one or more frames in Figma.',
  one: '1 frame selected',
  many: '{count} frames selected',
  save: 'Save for Calqo',
  toFigma: 'From Calqo',
  hint: 'In Calqo, export with “Send to Figma”. It opens on a new page here, and your pages stay as they are.',
  open: 'Open a file from Calqo',
  reading: 'Reading the frames…',
  building: 'Building the page…',
  cancel: 'Cancel',
  cancelled: 'Cancelled. Nothing was changed.',
  saved: 'Saved “{name}”. Import it in Calqo.',
  built: 'Done. The page has {count} frame(s).',
  fonts: 'Not available here, so Inter is used: {names}.',
  plain:
    'Kept as plain frames, because Figma would draw an instance differently: {names}.',
  failed: 'This did not work, and nothing was changed. {message}',
  other: 'This is not a file from Calqo.',
  newer: 'This file is from a newer version of Calqo. Update the plugin.',
  damaged: 'This file is damaged.',
  tooLarge: 'This design is too large to transfer in one go.',
  fromFigma: 'This file was saved in Figma. Import it in Calqo.',
};
const fr: typeof en = {
  intro:
    'Calqo fonctionne sur votre appareil : les créations voyagent sous forme de fichiers. Rien n’est envoyé en ligne.',
  toCalqo: 'Vers Calqo',
  none: 'Sélectionnez un ou plusieurs cadres dans Figma.',
  one: '1 cadre sélectionné',
  many: '{count} cadres sélectionnés',
  save: 'Enregistrer pour Calqo',
  toFigma: 'Depuis Calqo',
  hint: 'Dans Calqo, exportez avec « Envoyer vers Figma ». Le résultat s’ouvre sur une nouvelle page ; vos pages ne changent pas.',
  open: 'Ouvrir un fichier de Calqo',
  reading: 'Lecture des cadres…',
  building: 'Création de la page…',
  cancel: 'Annuler',
  cancelled: 'Annulé. Rien n’a été modifié.',
  saved: '« {name} » est enregistré. Importez-le dans Calqo.',
  built: 'Terminé. La page contient {count} cadre(s).',
  fonts: 'Police absente ici, remplacée par Inter : {names}.',
  plain:
    'Gardés comme simples cadres, car Figma dessinerait l’instance autrement : {names}.',
  failed: 'L’opération a échoué et rien n’a été modifié. {message}',
  other: 'Ce fichier ne vient pas de Calqo.',
  newer:
    'Ce fichier vient d’une version plus récente de Calqo. Mettez l’extension à jour.',
  damaged: 'Ce fichier est endommagé.',
  tooLarge: 'Cette création est trop volumineuse pour un seul transfert.',
  fromFigma: 'Ce fichier a été enregistré dans Figma. Importez-le dans Calqo.',
};

export function text(
  key: keyof typeof en,
  values: Record<string, string | number> = {},
): string {
  const strings = navigator.language.toLowerCase().startsWith('fr') ? fr : en;
  return strings[key].replace(/\{(\w+)\}/g, (_, name) =>
    String(values[name] ?? ''),
  );
}
