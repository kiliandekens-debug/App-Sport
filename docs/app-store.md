# Kadence : lancement sur l'App Store (préparé le 5/12/2026)

Choix de Kilian : app **gratuite** au lancement (un premium viendra plus tard, avec les achats intégrés d'Apple), **onglet Amis gardé**, **inscriptions ouvertes à tous** (le code d'invitation reste facultatif).

## Ce qui est fait dans l'app (v1.44.0, sur TestFlight)
- Conditions d'utilisation : https://sport.kadeon.be/conditions.html (tolérance zéro, signalement + blocage, traitement sous 24 h, pas d'avis médical, âge minimum 16 ans à confirmer). Acceptées une fois avant d'entrer dans le fil des amis ou de publier, lien à l'inscription et dans Profil › Réglages.
- Le mot « bêta » a disparu des écrans (Apple refuse les apps présentées comme des bêtas) : « code d'invitation », « Accès offert n° X ».
- Back-office : onglet « Signalements » (retirer le contenu ou classer sans suite).
- Manifeste de confidentialité (PrivacyInfo.xcprivacy) pour l'iPhone et la montre.

## À faire par Kilian avant de soumettre
1. **Appliquer la migration** `supabase/migrations/20261205_report_alert.sql` (notification à chaque signalement) et **redéployer la fonction edge `admin`** (onglet Signalements). Le contrôle automatique a bloqué ces deux changements en production.
2. **Créer un compte de démo** pour l'équipe de validation d'Apple (par exemple review@kadeon.be), avec quelques séances, une course et un ami, pour qu'elle voie l'app remplie.
3. **Captures d'écran** iPhone 6,9 pouces (1320 × 2868), de 3 à 10 : accueil, séance en cours, Progrès, plan de course, fiche d'une course, montre.
4. Remplir App Store Connect avec les textes ci-dessous, puis choisir le build 1.44.0 et soumettre.

## Fiche
- **Nom** : Kadence – Muscu & Course
- **Sous-titre** (30 car. max) : Ton coach jusque sur la montre
- **Catégorie** : principale Forme et santé, secondaire Sports
- **Prix** : gratuit. Disponibilité : tous les pays, ou la Belgique et la France pour commencer.
- **URL de confidentialité** : https://sport.kadeon.be/confidentialite.html
- **URL d'assistance** : https://sport.kadeon.be (contact : contact@kadeon.be)
- **Contrat de licence** : celui d'Apple (EULA standard) + les conditions de Kadence.
- **Texte promotionnel** (170 car. max) : Ton coach de muscu et de course : charges proposées à chaque série, plan de course qui s'adapte, et ta séance sur l'Apple Watch.
- **Mots-clés** (100 car. max) : musculation,running,coach,salle,séance,programme,fractionné,allure,plan,marathon,semi,gym

### Description
Kadence est ton coach de musculation et de course à pied, de la salle jusqu'au poignet.

MUSCULATION
• Ta séance du jour, prête à démarrer : programmes et routines, échauffement calculé, supersets.
• À chaque série, la charge à viser d'après tes dernières séances, et un badge quand un record est à portée.
• Chrono de repos sur l'écran verrouillé et dans la Dynamic Island.
• Progrès : 1RM estimé, records, volume par muscle, alerte quand un muscle est oublié, semaine allégée proposée quand la fatigue s'installe.

COURSE À PIED
• Un plan jusqu'à ta course (5 km, 10 km, semi, marathon), avec des allures calculées sur ton niveau.
• Le plan s'adapte à tes sorties réelles : séance trop dure, pause, reprise.
• Fiche de chaque sortie : tracé, temps au kilomètre, allure ajustée à la pente, records, parcours habituels, kilométrage des chaussures.
• Météo de ta prochaine sortie, avec les allures conseillées par temps chaud ou venteux.

APPLE WATCH
• Ta séance de muscu sur la montre : séries, charges, chrono de repos, fréquence cardiaque.
• Tes fractionnés envoyés à l'app Exercice, avec alertes d'allure et annonces vocales.
• Séances enregistrées dans Apple Santé.

ENTRE AMIS
• Partage les séances de ton choix avec tes amis, bravos et commentaires. Rien n'est public.

TES DONNÉES
• Pas de publicité, pas de pistage. Export de tes séances à tout moment, suppression du compte en un geste.

Kadence ne remplace pas l'avis d'un médecin. Demande conseil avant de commencer un entraînement.

### Notes pour la validation (App Review)
Compte de démo : [e-mail] / [mot de passe]. Le compte contient des séances, des courses et un ami pour voir toutes les fonctions.
Le code d'invitation à l'inscription est facultatif. Apple Santé sert à importer les courses et à lire la forme (VO2 max, FC au repos, sommeil). L'Apple Watch n'est pas obligatoire.
Contenu des utilisateurs (onglet Amis) : visible uniquement entre amis acceptés. Conditions à accepter avant l'accès, signalement et blocage sur chaque publication et commentaire, signalements traités sous 24 h depuis notre back-office.

## Étiquettes de confidentialité (App Store Connect › Confidentialité de l'app)
Pistage : non. Toutes les données ci-dessous sont **liées à l'identité** et servent uniquement au **fonctionnement de l'app** :
- Coordonnées : adresse e-mail. Nom (nom affiché dans le fil des amis).
- Santé et forme : santé (FC, calories) et forme physique (séances, courses).
- Localisation : localisation précise (tracé GPS des courses importées).
- Contenu de l'utilisateur : autre contenu (publications, commentaires), assistance (« Donner mon avis »).
- Identifiants : identifiant de l'utilisateur.
Données lues dans Apple Santé sans sortir de l'iPhone (VO2 max, FC au repos, VFC, sommeil) : non collectées au sens d'Apple.

## Classification par âge (questionnaire)
Contenu généré par les utilisateurs : oui (entre amis, avec modération). Conseils médicaux ou de bien-être : oui, conseils d'entraînement sans avis médical. Pas de violence, de jeux d'argent, de contenu sexuel ni de navigateur web. Messagerie libre : non (commentaires entre amis seulement).

## Après la sortie
- Premium : passer par les achats intégrés d'Apple (StoreKit, par exemple RevenueCat) ; aucun lien vers un paiement externe dans l'app. Les accès offerts aux bêta-testeurs (table grants) peuvent rester.
- Une nouvelle version = un push sur main (TestFlight automatique), puis « Soumettre » dans App Store Connect.
