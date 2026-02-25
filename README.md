# 🎬 Ona Video Maker

**Ona Video Maker** est une application web qui permet de créer des montages vidéo professionnels directement dans le navigateur. Téléversez vos clips, choisissez un format de sortie et laissez l'application générer un montage fluide, prêt à être publié sur YouTube, Instagram, TikTok et bien d'autres.

---

## ✨ Fonctionnalités

| Fonctionnalité | Détail |
|---|---|
| 📤 Upload multi-fichiers | Glisser-déposer ou sélection classique (MP4, MOV, AVI, MKV, WebM…) |
| 🎬 Formats de sortie | YouTube Shorts (9:16), YouTube Standard (16:9), Instagram Reels, TikTok, Instagram Post (1:1), Twitter/X |
| ✂️ Transitions | Fondu enchaîné (xfade) ou coupe franche |
| 🤖 Titre IA | Génération automatique d'un titre accrocheur via OpenAI (optionnel) |
| 📥 Téléchargement | Vidéo finale optimisée H.264/AAC prête à l'emploi |

---

## 🚀 Installation

### Prérequis

- Python 3.10+
- **FFmpeg** installé et disponible dans le `PATH`  
  - macOS : `brew install ffmpeg`  
  - Ubuntu/Debian : `sudo apt install ffmpeg`  
  - Windows : [ffmpeg.org](https://ffmpeg.org/download.html)

### Lancement

```bash
# 1. Cloner le dépôt
git clone https://github.com/Perito009/Ona_Video_Maker.git
cd Ona_Video_Maker

# 2. Créer un environnement virtuel
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate

# 3. Installer les dépendances
pip install -r requirements.txt

# 4. (Optionnel) Configurer la clé OpenAI pour les titres IA
cp .env.example .env
# Éditez .env et ajoutez votre OPENAI_API_KEY

# 5. Démarrer l'application
python app.py
```

Ouvrez [http://localhost:5000](http://localhost:5000) dans votre navigateur.

---

## 🗂️ Structure du projet

```
Ona_Video_Maker/
├── app.py              # Backend Flask (routes, traitement vidéo, intégration IA)
├── requirements.txt    # Dépendances Python
├── .env.example        # Exemple de configuration
├── templates/
│   └── index.html      # Interface utilisateur
└── static/
    ├── css/style.css   # Styles (thème sombre moderne)
    └── js/main.js      # Logique frontend (upload, polling, rendu)
```

---

## 🔧 Formats de sortie disponibles

| Format | Résolution | Ratio | Durée max |
|---|---|---|---|
| YouTube Shorts | 1080×1920 | 9:16 | 60 s |
| YouTube Standard | 1920×1080 | 16:9 | — |
| Instagram Reels | 1080×1920 | 9:16 | 90 s |
| TikTok | 1080×1920 | 9:16 | 60 s |
| Instagram Post | 1080×1080 | 1:1 | 60 s |
| Twitter / X | 1280×720 | 16:9 | 140 s |

---

## ⚙️ Variables d'environnement

| Variable | Description | Requis |
|---|---|---|
| `OPENAI_API_KEY` | Clé API OpenAI pour la génération de titres IA | Non |
| `SECRET_KEY` | Clé secrète Flask | Non (dev) |

---

## 📄 Licence

MIT