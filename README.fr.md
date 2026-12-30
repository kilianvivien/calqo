<p align="center">
  <img src="public/calqo-icon.png" alt="" width="96" />
</p>

<h1 align="center">Calqo</h1>

<p align="center">
  <a href="README.md">English</a> · <strong>Français</strong>
</p>

<p align="center">
  <strong>Concevez une fois. Publiez dans tous les formats et toutes les langues.</strong><br />
  Un éditeur open source de visuels pour les réseaux sociaux et de courtes animations.<br />
  Fonctionne hors ligne dans votre navigateur ou sur macOS. Aucun compte requis.
</p>

<p align="center">
  <a href="https://github.com/kilianvivien/calqo/releases/latest"><img src="https://img.shields.io/github/v/release/kilianvivien/calqo?display_name=tag&amp;style=flat-square&amp;color=007AFF" alt="Dernière version" /></a>
  <a href="#télécharger"><img src="https://img.shields.io/badge/macOS-Apple%20Silicon-24262F?style=flat-square&amp;logo=apple" alt="macOS pour Apple Silicon" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/kilianvivien/calqo?style=flat-square&amp;color=16835D" alt="Licence MIT" /></a>
</p>

<p align="center">
  <a href="https://github.com/kilianvivien/calqo/releases/latest"><strong>Télécharger pour Mac ↓</strong></a>
  &nbsp; · &nbsp; <a href="#lancer-depuis-les-sources">Utiliser dans le navigateur</a>
  &nbsp; · &nbsp; <a href="#galerie-de-modèles">Voir les modèles</a>
  &nbsp; · &nbsp; <a href="docs/plan.md">Feuille de route (en anglais)</a>
</p>

<p align="center">
  <img src="public/screen-1.1.png" alt="L’éditeur Calqo avec une affiche de Noël représentant un hamster dessiné sur le canevas, et l’onglet Agent ouvert, où Codex vient d’ajouter un message modifiable sous le hamster" width="100%" />
</p>

## Un projet, toute une campagne

Créez une annonce d’événement au format carré, adaptez-la en story, puis passez
de l’anglais au français pour vérifier le titre. Les mises en page et les
traductions restent ensemble dans un seul fichier `.calqo` modifiable. Exportez
un ZIP avec un dossier par langue.

| | Ce que vous pouvez faire |
| --- | --- |
| **Concevoir** | Partez de l’un des 90 modèles ou d’un canevas vierge. Changez le style ou animez un design avec un seul thème. Ajoutez vos polices, logos, palettes, photos et SVG. |
| **Retoucher des photos** | Supprimez un arrière-plan, effacez une imperfection, ajustez les courbes et les couleurs, ou appliquez l’un des 20 looks. L’original reste intact. |
| **Dessiner et styliser le texte** | Utilisez une plume de Bézier, combinez des formes, courbez du texte et remplissez un titre avec une photo ou un dégradé. |
| **Redimensionner** | Déclinez une publication en plusieurs formats d’un coup. Vérifiez les copies, ou annulez l’ensemble en une seule étape. |
| **Traduire** | Rédigez plusieurs versions de chaque calque de texte. La langue du contenu se choisit indépendamment de celle de l’interface. |
| **Animer** | Faites apparaître un titre mot par mot, ajoutez une transition entre plans de travail et prévisualisez le résultat sur le canevas. |
| **Exporter** | Enregistrez en PNG, JPEG, WebP, SVG, PDF, HTML modifiable, MP4 ou GIF. Regroupez des plans de travail en carrousel et exportez un PDF par langue. [Comparer les formats d’export (en anglais) →](docs/export-fidelity.md) |
| **Conserver votre travail** | Stockez vos projets sur votre appareil, transférez-les sous forme de fichiers JSON ouverts avec leurs ressources intégrées, ou sauvegardez toute votre bibliothèque. |

## Galerie de modèles

<p align="center">
  <a href="public/starters/weekly-mood.calqo"><img width="32%" src="public/starters/thumbnails/weekly-mood.webp" alt="Sondage d’humeur de la semaine en vert citron, violet et rose" /></a>
  <a href="public/starters/music-release.calqo"><img width="32%" src="public/starters/thumbnails/music-release.webp" alt="Annonce du single Neon River avec un disque vinyle" /></a>
  <a href="public/starters/reading-list.calqo"><img width="32%" src="public/starters/thumbnails/reading-list.webp" alt="Liste de lecture éditoriale crème et bleu marine" /></a>
</p>

Choisissez un aperçu pour examiner son fichier de projet, ou
[parcourez les 90 modèles](public/starters/). Dans Calqo, ouvrez un modèle et
remplacez les textes, couleurs et images d’exemple par les vôtres.

## Nouveautés de la 1.4.0

- **3D et relief** — Inclinez et retournez les calques, déplacez une caméra, extrudez du texte, donnez du relief aux photos et placez un design dans un téléphone ou une affiche.
- **Animation** — Dessinez vos courbes et vos ressorts, animez chaque propriété sur sa piste et changez de style avec les thèmes, le rythme et l’intensité.
- **Scènes et données** — Reliez les calques de deux plans, créez des boucles parfaites et transformez un tableau collé ou un fichier CSV en graphique animé.
- **Exports** — Mettez les exports en file d’attente et reprenez-les après une interruption, avec davantage de formats animés.
- **Fenêtres et versions** — Travaillez dans plusieurs fenêtres, montrez un design dans une fenêtre de lecture et revenez à une version nommée. L’app Mac retient la taille et la position de ses fenêtres.

**Faites une sauvegarde avant la mise à jour** dans **Réglages → Sauvegarde**. La
version 1.3 ne peut pas ouvrir les projets enregistrés par la 1.4.0.

### Essayer la 3D et le relief

Sélectionnez un calque et ouvrez **3D** dans les propriétés. Pour un texte,
cochez **Extruder le texte** et réglez la profondeur, l’angle et la couleur des
côtés. Pour une photo, supprimez le fond puis choisissez **Ajouter du relief**.
Le sujet et le fond ont chacun leur mouvement. Choisissez un effet de **Surface**
et lancez la lecture dans **Animation**. Ces effets nécessitent WebGL 2 et
restent fixes en HTML.

Avec deux plans de travail, ouvrez **Maquette** dans les réglages du plan pour
insérer une capture de l’autre plan dans un téléphone ou une affiche.
Consultez les [notes de la 1.4.0](docs/plan-1.4.0.md) pour les limites et les
vérifications sur Mac.

## Nouveautés de la 1.3.1

- Faites glisser le côté d’un bloc de texte pour voir les lignes se réorganiser en direct. Tirez sur un coin pour agrandir ou réduire le texte.
- Créez et modifiez vos visuels dans la même fenêtre IA. Générez des images depuis l’outil Image.
- Retrouvez les réglages courants dans l’inspecteur et le PDF parmi les autres formats d’export. Le bouton de glisser-déposer a disparu. Pour enregistrer un PNG, choisissez Exporter.

## Nouveautés de la 1.3.0

- **Vitesse** — Déplacer, annuler et zoomer ne redessinent que ce qui change. Les grandes photos et les exports ne bloquent plus l’éditeur.
- **Fichiers de design** — Ouvrez des fichiers SVG, PDF, Photoshop et Illustrator compatibles PDF en calques modifiables, et renvoyez du SVG, du PDF ou du PSD. Un plugin relie Figma. [En savoir plus →](#travailler-avec-dautres-apps)
- **Thèmes et modèles** — Changez le style d’un design ou animez-le en un clic, ou partez de l’un des 90 modèles. [En savoir plus →](#thèmes-et-modèles)
- **Campagnes** — À partir d’un design et d’un tableau, créez tous vos posts, dans chaque langue et chaque format. [En savoir plus →](#campagnes)
- **Sur Mac** — Ouvrez un fichier `.calqo` d’un double-clic, retrouvez les fichiers récents, faites glisser vos créations vers d’autres apps et détourez une photo avec Apple Vision.
- **Au quotidien** — Trouvez toutes les commandes avec <kbd>⌘K</kbd>, ajoutez un QR code, gardez vos pinceaux et retrouvez les fichiers manquants. [En savoir plus →](#raccourcis-du-quotidien)

**Faites une sauvegarde avant la mise à jour** dans **Réglages → Sauvegarde**. Une fois
un projet enregistré par la 1.3.0, la 1.2.1 ne peut plus ouvrir la copie de sa bibliothèque.

## Nouveautés de la 1.2.1

- Le menu du canevas, plus court, s’ouvre au niveau du pointeur. Le faire défiler ne déplace plus le canevas, et les commandes secondaires se trouvent sous **Plus d’actions**.
- La vérification signale moins de faux problèmes pour les ombres de texte, les titres rapprochés et les illustrations.

## Nouveautés de la 1.2.0

- **Animation** — Décalez plusieurs calques, ajustez leurs trajectoires et réutilisez des mouvements dans la chronologie étendue.
- **Dessin** — Prévisualisez 18 pinceaux dans l’inspecteur. Réglez la taille, le débit, la dynamique et la stabilisation de chacun. Affinez les tracés et les formes sur la toile.
- **Édition** — Un clic droit permet d’aligner, de grouper ou de verrouiller les calques. Retrouvez les outils de dessin et de vérification dans le menu du navigateur et la barre des menus de macOS.
- **Mise en page** — Mettez en forme des passages de texte, adaptez la disposition aux traductions et réutilisez vos composants et variables de marque entre projets.
- **Vérification** — Repérez les problèmes par format et par langue avant l’export. Les repères des plateformes restent invisibles dans le fichier final.

## Nouveautés de la 1.1.1

Améliorations du dessin par agent, d’après les retours de Codex après une
session de travail dans Calqo :

- **Illustrations SVG.** Les agents peuvent transmettre du code SVG à Calqo et
  obtenir un seul calque SVG modifiable, nettoyé comme un fichier importé.
- **Images générées.** Dans le chat de l’agent, Codex et Antigravity peuvent
  insérer les images qu’ils génèrent directement depuis leurs propres dossiers
  d’images. Ils n’ont plus besoin de les envoyer en base64.
- **Exemples prêts à l’emploi.** Les outils d’édition incluent désormais des
  exemples d’arrière-plan, de texte, de forme et de modification, pour que les
  agents trouvent le bon format du premier coup.
- **Corrections plus claires.** Quand un agent place un champ au mauvais
  endroit, Calqo indique où il doit aller, par exemple que `fontSize` se place
  dans `style`. La typographie placée hors de `style` est désormais refusée au
  lieu d’être ignorée sans avertissement.

## Nouveautés de la 1.1.0

- **Aperçu du chat avec un agent sur macOS.** Ouvrez l’onglet Agent dans
  l’inspecteur pour discuter avec votre installation de Mistral Vibe et lui
  demander de modifier le canevas.
- **Validations et activité sur le canevas.** Choisissez le modèle, l’effort de
  réflexion et le mode de validation dans l’inspecteur. Consultez l’activité
  regroupée, les aperçus des modifications appliquées et annulez la dernière
  modification de l’agent.
- **Modèles Mistral.** Le sélecteur de modèles propose désormais Mistral 5 Flash
  et Mistral 5 Nano.

## Nouveautés de la 1.0.2

- **Courbes :** faites glisser les points du graphique pour ajuster les tons,
  sur tous les canaux ou séparément pour le rouge, le vert et le bleu.
- **Retouche :** une fenêtre repensée avec une barre d’outils, des instructions
  pas à pas, une comparaison avec l’original et des bords à faire glisser pour
  agrandir une photo.

## Nouveautés de la 1.0.1

- **Navigation sur le canevas :** seul l’outil de sélection choisit et déplace
  les calques. L’outil main, ou la touche <kbd>Espace</kbd> maintenue, déplace
  le canevas exactement avec le pointeur.
- **Zoom :** utilisez la molette, un pincement sur le trackpad ou un double-clic
  sur une zone vide du canevas. Deux doigts font défiler.
- **Modèles :** 14 nouveaux modèles, des designs rafraîchis et des aperçus en
  pleine page.

## Nouveautés de la 1.0.0

- **Photos :** courbes, bandes de couleur, LUT et 20 looks. Corrigez, clonez,
  effacez des objets et supprimez des arrière-plans, sur votre appareil ou avec
  votre propre clé d’API.
- **Masques et effets :** écrêtez une photo sur un texte ou une forme, peignez
  des masques de calque et combinez 16 modes de fusion avec des ombres, des
  lueurs et des flous.
- **Vectoriel :** dessinez avec une plume de Bézier, modifiez les nœuds et
  combinez des formes.
- **Texte :** texte courbé et déformé, remplissages photo, dégradé et motif,
  contours et surlignages.
- **Formats :** redimensionnez un design en plusieurs formats d’un coup,
  regroupez des plans de travail en carrousel et exportez des PDF multipages.
- **Images par IA :** générez, étendez, remplissez et agrandissez des images
  avec OpenAI ou Gemini, avec votre propre clé.
- **Prise en main :** une visite guidée interactive et un sélecteur de format
  plus clair.

Les projets passent au schéma v3 à leur ouverture. Les versions antérieures de
Calqo ne peuvent plus les ouvrir ensuite : sauvegardez votre bibliothèque avant
la mise à jour.

Les notes des versions précédentes se trouvent sur la
[page des versions](https://github.com/kilianvivien/calqo/releases).

## Télécharger

**[Télécharger Calqo 1.4.0 pour Apple Silicon](https://github.com/kilianvivien/calqo/releases/tag/v1.4.0)** · [Toutes les versions](https://github.com/kilianvivien/calqo/releases)

L’app Mac est signée ad hoc et n’est pas notarisée. Au premier lancement, macOS
peut vous demander de l’autoriser dans **Réglages Système → Confidentialité et
sécurité → Ouvrir quand même**. Les mises à jour signées se vérifient dans
**Réglages → Mises à jour**.

Sur Mac, double-cliquez sur un fichier `.calqo` dans le Finder pour l’ouvrir. Un point
dans le bouton rouge de fermeture signale des modifications non enregistrées.

### Les ajouts sur Mac et leur équivalent sur le web

| Sur Mac | Sur le web |
| --- | --- |
| Détourage en un clic avec Apple Vision (macOS 14 ou ultérieur), sans rien installer | Le modèle U²-Netp à télécharger |
| Les nouvelles photos sont cadrées sur les visages ou le sujet principal | Les nouvelles photos sont cadrées sur leur centre |
| Glisser un plan de travail ou une sélection vers n’importe quelle app | Glisser vers le bureau dans Chrome ou Edge, sinon utiliser l’export |
| Feuille de partage, progression de l’export dans le Dock, affichage dans le Finder | La feuille de partage du navigateur ou un téléchargement |
| Couleur d’accentuation et matière de fenêtre du système | L’accent et le verre de Calqo |

Chaque version détaille ses changements sur la
[page des versions](https://github.com/kilianvivien/calqo/releases). Pour
essayer les changements non publiés, [lancez Calqo depuis les sources](#lancer-depuis-les-sources).

## Premiers pas

La visite guidée s’ouvre au premier lancement de Calqo. Vous y créez une petite
affiche : détourer la photo, styliser le titre, changer de langue, décliner
d’autres formats et exporter. Rouvrez-la depuis **Réglages → Général → Visite
guidée**.

Essayez ensuite ceci sur votre propre design :

1. **Remplir un titre avec une photo.** Placez la photo juste au-dessus d’un calque de texte, sélectionnez la photo et choisissez **Écrêter sur le calque inférieur**. Changez de langue : le masque suit les mots.
2. **Dessiner une forme personnalisée.** Appuyez sur <kbd>P</kbd> pour la plume. Cliquez pour les angles, faites glisser pour les courbes et appuyez sur <kbd>Entrée</kbd> pour terminer.
3. **Redimensionner le design.** Ouvrez **Calques → Redimensionner vers…** et choisissez plusieurs formats. Une seule annulation défait l’ensemble. Sur téléphone, Redimensionner se trouve dans **Espace**.
4. **L’emporter avec vous.** Choisissez **Enregistrer le fichier .calqo** pour conserver ensemble les photos d’origine, les masques et les modifications enregistrées.

## Travailler avec d’autres apps

- **Fichier → Ouvrir un fichier de design** transforme un fichier SVG, PDF, Photoshop ou
  Illustrator compatible PDF en nouveau projet. **Placer comme illustration** l’ajoute au
  plan de travail actuel sous forme de groupe. Vous pouvez aussi déposer un fichier PDF,
  Photoshop ou Illustrator sur le canevas.
- Avant tout ajout, Calqo compare le résultat avec l’original et indique ce qui reste
  modifiable, ce qui a changé, ce qui est devenu une image et ce qui a été laissé de côté.
- **Fichier → Exporter pour modification** crée un SVG ou un PDF vectoriel avec du texte
  modifiable ou vectorisé, ou un PSD avec ses calques. Dans un PSD, le texte est en pixels.
- **Figma** passe par un [petit plugin](plugins/figma/README.md) (en anglais) à installer
  vous-même. Les cadres, composants et variables voyagent dans les deux sens sous forme
  de fichiers, et Calqo peut ne reprendre que ce qui a changé.
- **Illustrator** dispose d’un [script](plugins/illustrator/README.md) (en anglais) qui
  recrée un design en objets modifiables. C’est un prototype, pas encore essayé dans
  Illustrator.

Tout cela fonctionne sur le web, sur Mac et hors ligne. [Ce qui est conservé, et les
limites (en anglais) →](docs/interchange.md)

## Thèmes et modèles

- **Objet → Thème de design**, ou l’onglet Style, donne un nouveau style à un design
  terminé : 16 thèmes, clairs et sombres, avec **Mélanger les couleurs** et un aperçu de
  votre propre design. Les photos, les logos et les calques verrouillés ne changent pas,
  et les couleurs liées à votre marque restent.
- **Thème d’animation** anime chaque calque selon son rôle : **Calme**, **Vif**,
  **Rebond**, **Éditorial**, **Cinéma**, **Cascade**, **Flottant** ou **Croisé**.
  **Durée** accélère ou ralentit chacun d’eux. Les animations réglées à la main sont gardées, sauf si vous
  en décidez autrement.
- Une seule annulation suffit à chaque fois. **Modifier comme mon thème** enregistre votre
  version dans la Bibliothèque, d’où vous pouvez la partager.
- Calqo reconnaît le rôle de chaque calque : titre, texte secondaire, photo, logo, bouton
  ou fond. Corrigez-le sous **Rôle** dans l’inspecteur.
- Cherchez un modèle par usage, format, style ou animation, et survolez-le pour le voir
  bouger.

## Campagnes

- **Fichier → Campagne** crée de nombreux posts à partir d’un design. Collez les lignes
  d’un tableau ou ouvrez un fichier CSV, associez chaque colonne à un texte, une image ou
  un QR code, puis choisissez les formats. Une colonne peut contenir une seule langue.
- Vérifiez trois posts et tous les manques avant de lancer la création. La planche
  affiche ensuite tous les posts côte à côte.
- Modifiez le design ou le tableau plus tard, puis vérifiez l’effet sur chaque post. Ce
  que vous avez changé à la main reste, et vous pouvez le verrouiller.
- Exportez avec des noms comme `{locale}/{product}-{format}`. Après une interruption,
  Calqo n’exporte que les fichiers manquants, en échec ou dépassés.

Un projet contient au plus 100 plans de travail, posts de campagne compris.

## Raccourcis du quotidien

- <kbd>⌘K</kbd> trouve commandes, calques, plans de travail, modèles et réglages, en
  français ou en anglais. Si une commande est indisponible, Calqo dit pourquoi.
- **QR code**, dans ⌘K ou d’un clic droit sur le canevas, crée hors ligne un code pour un
  lien, un texte ou des coordonnées.
- **Fichier → Médias et polices** retrouve les fichiers manquants dans un dossier et
  remplace une image ou une police partout.
- **Coller une partie du style**, dans ⌘K, ne reprend que le fond, le contour, les effets,
  le texte ou les réglages photo d’un calque copié.
- **Mes pinceaux**, dans les réglages du pinceau, garde vos pinceaux sur cet appareil et
  les partage sous forme de fichier.

## Outils photo

Sélectionnez une photo pour ajuster l’exposition, les courbes, les bandes de
couleur et les LUT, changer son mode de fusion, ou ajouter des ombres et des
lueurs. **Retoucher l’image** ouvre les pinceaux de correction et de clonage.
Ces outils s’exécutent sur votre appareil et fonctionnent hors ligne.

La suppression automatique d’arrière-plan et l’effacement d’objets nécessitent
un modèle. Installez une fois les packs open source U²-Netp et MI-GAN dans
**Réglages → IA → Modèles d’image** pour les utiliser hors ligne, ou choisissez
un fournisseur d’API avec votre propre clé. La suppression manuelle
d’arrière-plan n’a besoin ni de l’un ni de l’autre.

> [!NOTE]
> Calqo est testé principalement dans Chrome sur ordinateur et sur Apple
> Silicon. L’installation de l’app web sur l’écran d’accueil est expérimentale.
> Les téléphones affichent tous les designs, mais certains outils, comme la
> plume et le mode Animation, nécessitent un écran plus grand. La
> [feuille de route](docs/plan.md) liste les vérifications en cours.

## Dessin et sélection

Réglez la **Stabilisation** du pinceau pour lisser un tracé tremblé ; les
angles et les extrémités restent où vous les avez dessinés. Les outils de
forme affichent la taille pendant le tracé : maintenez ⇧ pour garder les
proportions, ⌥ pour partir du centre ou ⌘ pour suspendre le magnétisme.
Faites glisser les poignées d’un rectangle, d’un polygone ou d’une étoile
pour arrondir les coins ou changer le nombre de côtés et la profondeur.
Survolez un bouton booléen pour prévisualiser le résultat.

Le survol entoure ce qu’un clic sélectionnerait. ⌥-clic passe d’un calque
superposé à l’autre, et ⌘-clic sélectionne un calque dans un groupe.
Faites glisser sur une zone vide pour sélectionner : ⇧ ajoute, ⌥ retire et
⌘ ne prend que les calques entièrement inclus. Échap annule une sélection,
un déplacement ou une poignée en cours.

## Typographie et mise en page

Sélectionnez des mots dans un calque de texte, sur le canevas ou dans
l’inspecteur, puis appuyez sur ⌘B, ⌘I ou ⌘U, ou utilisez la petite barre
d’outils, pour mettre cette seule plage en gras, en italique, la souligner,
la recolorer ou changer son approche. Chaque langue garde sa propre mise en
valeur, qui suit le texte quand vous le modifiez. Dans **Espacement et
alignement**, réglez l’espace entre paragraphes, le crénage par paire, les
**Lignes équilibrées** pour les titres et l’**Alignement optique** qui fait
déborder guillemets et ponctuation.

Sélectionnez quelques calques et choisissez **Ajouter une mise en page
auto** pour les empiler avec un écart et des marges fixes. Le texte suit sa
longueur : une traduction plus longue pousse le bouton vers le bas au lieu
de le chevaucher, et le redimensionnement magique conserve la pile.
Enregistrez la typographie d’un calque comme **Style typographique** pour y
lier d’autres calques ; une mise à jour du style prévisualise d’abord chaque
calque concerné. Activez les colonnes et la ligne de base dans
**Repères**, et les **Suggestions d’espacement** pour repérer
les mots isolés et les écarts presque égaux.

## Composants et variables de marque

Sélectionnez un groupe, ou quelques calques, et choisissez **Créer un
composant**. Ce groupe devient le principal : modifiez-le et chaque copie
suit. Dans une copie, vous pouvez changer le texte, les images, les couleurs
et la visibilité, pour que chaque langue garde son propre appel à l’action.
Le reste reste synchronisé, et **Protéger dans les instances** verrouille un
élément entièrement. **Rétablir les remplacements** et **Détacher** sont à un
clic.

L’onglet **Bibliothèque** garde composants, images et modèles pour tous les
projets de cet appareil. Insérer un composant le copie dans le projet, qui
s’ouvre donc partout. Quand vous publiez une nouvelle version, les autres
projets proposent une mise à jour et ne changent que si vous l’acceptez.
Leur texte traduit est conservé.

Dans **Style ▸ Variables**, nommez des couleurs et des espacements, liez-y
remplissages, texte, écarts et marges, et prévisualisez une modification sur
le canevas avant de l’appliquer. Un profil de marque peut contenir les mêmes
variables et styles de texte, que les projets reprennent par nom.

## Vérifier avant d’exporter

Cliquez sur **Vérifier** dans la barre d’état pour contrôler tous les formats
et toutes les langues d’un coup. Calqo signale le texte coupé par son cadre,
les traductions manquantes, les fichiers manquants, les images agrandies
au-delà de leur résolution, le texte qui se chevauche, le contraste trop
faible, le texte qui s’écarte de son style lié et le texte placé sous
l’interface d’une plateforme. Pour les animations, il vérifie que chaque
ligne reste assez longtemps à l’écran pour être lue et que la boucle ne
saute pas. **Voir le calque** ouvre le bon format, la bonne langue
et le bon calque. Les chevauchements et autres avertissements voulus peuvent
être marqués comme tels ; ce qui doit être corrigé ne peut pas l’être. Les
contrôles tournent sur votre appareil et fonctionnent hors ligne.

**Plateformes** (ou **Repères** dans l’inspecteur) affiche les recadrages des fils, les zones d’interface et
une zone de sécurité pour Instagram, TikTok, YouTube et d’autres. Ces
repères sont approximatifs et restent dans l’éditeur ; ils n’apparaissent
jamais dans les exports. **Formats** encode le plan de travail dans plusieurs
formats pour comparer poids et qualité côte à côte.

La **critique IA** est facultative. Calqo montre exactement ce qu’il
enverrait, une description textuelle du plan de travail et, si vous
l’autorisez, un petit aperçu, avant que quoi que ce soit ne quitte votre
appareil. Vous appliquez les suggestions une par une, et chacune peut être
annulée.

## Mode Animation

Sur ordinateur, passez de **Création** à **Animation** et sélectionnez un
calque. Combinez une entrée, une emphase et une sortie, ou utilisez des
images-clés de pose pour plus de contrôle. Faites défiler l’aperçu, puis
exportez localement en MP4, en GIF ou en HTML animé autonome.

Agrandissez la timeline pour voir tous les calques sur une même tête de
lecture. Faites glisser ou décalez les minutages, échelonnez plusieurs
calques, bouclez une plage et vérifiez le raccord de la boucle. Les calques
à images-clés affichent leur trajectoire sur le canevas, et chaque segment
peut avoir sa propre accélération. Copiez un mouvement d’un calque à
l’autre ou enregistrez-le comme préréglage sur cet appareil. Avant
l’export, Calqo vous prévient si un format perd une partie du mouvement.

<details>
<summary><strong>Préréglages de mouvement, limites et encodage vidéo</strong></summary>

| Étape | Préréglages |
| --- | --- |
| Entrée | Fondu, glissement, pop, montée, balayage, flou, machine à écrire, mots qui montent |
| Emphase | Pulsation, oscillation, flottement |
| Sortie | Fondu, glissement, pop, balayage, flou |

Réglez la durée, la direction, la distance et l’accélération sans modifier la
mise en page statique. Les clips durent jusqu’à 60 secondes. Le GIF a des
limites supplémentaires de taille, de durée et de cadence. La fenêtre d’export
indique les ajustements éventuels.

Sur Apple Silicon, Calqo utilise VideoToolbox pour l’encodage matériel et se
replie sur WebCodecs si nécessaire. Choisissez une préférence dans
**Réglages → Encodeur vidéo**. Sur téléphone, l’édition se limite aux designs
statiques.

</details>

## Outils IA facultatifs

Partez d’une consigne, réécrivez une légende ou traduisez en plusieurs langues
d’un coup. Les modèles générés arrivent sous forme de calques validés et
modifiables. Une modification du plan de travail par l’IA s’annule en une seule
étape.

L’IA est désactivée par défaut. Choisissez Apple Intelligence sur Mac, Ollama ou
un fournisseur d’API compatible. La génération d’images, le remplissage
génératif, l’extension et l’agrandissement utilisent votre propre clé d’API et
envoient le contenu indiqué lorsque vous validez.

L’app Mac stocke les clés dans le trousseau. Le stockage dans le navigateur
nécessite votre accord. Les clés ne figurent jamais dans les fichiers de projet
ni dans les sauvegardes.
[Lire le guide des fournisseurs et de la confidentialité (en anglais) →](docs/Old/ai-providers.md)

## Dessin par agent

Connectez Codex, Claude Code, Antigravity, OpenCode ou tout autre client MCP
Streamable HTTP dans **Réglages → Dessin par agent** de l’app Mac. Un agent peut
examiner le plan de travail ouvert, disposer des calques modifiables, ajouter
des illustrations SVG, insérer des images générées ou locales et préparer des
variantes linguistiques. Chaque modification correspond à une étape
d’annulation et renvoie un aperçu du plan de travail.

Ce serveur expérimental est désactivé par défaut. Il écoute sur `127.0.0.1`,
exige un jeton d’appairage et demande votre accord dans l’app avant toute
modification. Gardez le jeton privé.
[Consulter les limites du MCP (en anglais) →](docs/mcp-known-limitations.md)

## Lancer depuis les sources

Avec Node.js et pnpm installés, clonez le dépôt et lancez l’éditeur dans le
navigateur.

```bash
git clone https://github.com/kilianvivien/calqo.git
cd calqo
pnpm install
pnpm dev
```

Ouvrez [localhost:5173](http://localhost:5173). Pour l’app macOS, installez Rust
et les outils de développement Apple, puis lancez `pnpm tauri:dev`.

<details>
<summary><strong>Tests, compilations et vérifications avant publication</strong></summary>

```bash
pnpm release:check   # Cohérence des versions, typecheck, lint et tests unitaires
pnpm build           # Build web de production
pnpm e2e             # Tests dans le navigateur
pnpm verify          # Les trois vérifications ci-dessus
pnpm tauri:build     # App macOS et DMG avec VideoToolbox
```

Les tests dans le navigateur utilisent Google Chrome stable 156.0.8078.73 ou
ultérieur. Si besoin, installez-le avec `pnpm exec playwright install chrome`.
Définissez `CALQO_WEBKIT=1` pour inclure Playwright WebKit.

Le workflow Release produit un brouillon et vérifie l’encodeur natif et les
artefacts de mise à jour signés. Voir le
[guide de publication (en anglais)](docs/releasing.md).

</details>

<details>
<summary><strong>Architecture et structure du projet</strong></summary>

Calqo est un éditeur React 19 + TypeScript, rendu avec Konva et empaqueté avec
Tauri. Zustand + Immer gèrent l’état de l’éditeur, Dexie stocke les projets et
les fichiers dans le navigateur, Zod définit le contrat de projet, Tailwind v4
fournit le système d’interface et react-i18next traduit l’interface en anglais
et en français.

Les frontières importantes sont volontaires :

- `src/lib/schema/` est le contrat de projet pour la persistance, les imports et
  l’IA.
- `src/editor/commands/` gère les modifications de projet, l’historique et
  l’enregistrement automatique.
- `src/lib/adapters/` sépare le stockage et les API du navigateur des
  implémentations natives Tauri.
- `src/editor/mcp/` valide et exécute les opérations des agents par le même
  chemin que les modifications manuelles.
- `src/editor/export/` gère l’export raster, SVG, HTML, ZIP et multilingue.
- `src/editor/animation/` compile les préréglages d’animation en une
  représentation par images-clés partagée par la lecture en direct et tous les
  exports animés.

</details>

## Périmètre

Calqo se concentre sur les visuels RVB pour écrans. Il ne vise pas à être un
outil d’impression ou CMJN, une plateforme de collaboration en temps réel, un
calendrier de publication, une place de marché de modèles ni un éditeur vidéo.
L’animation est un mouvement appliqué à un design, limitée à 60 secondes, sans
audio ni séquences importées.

## Contribuer

Les [tickets](https://github.com/kilianvivien/calqo/issues) et les pull requests
sont les bienvenus. Consultez la [feuille de route](docs/plan.md) pour
connaître les priorités actuelles et lancez `pnpm typecheck` et `pnpm test`
avant de committer.

## Licence

[MIT](LICENSE) © Kilian Vivien · [Mentions tierces](public/THIRD-PARTY-NOTICES.txt) · [Crédits des modèles](public/starters/CREDITS.md)
