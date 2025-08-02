# 🚀 Todo App Pro - Guide de Déploiement Complet

Une application de gestion de tâches moderne et sécurisée avec authentification, développée avec Node.js, PostgreSQL, Redis, et Docker.

## 📋 Table des Matières

- [Aperçu du Système](#aperçu-du-système)
- [Prérequis](#prérequis)
- [Installation Rapide](#installation-rapide)
- [Configuration Détaillée](#configuration-détaillée)
- [Sécurité](#sécurité)
- [Maintenance](#maintenance)
- [Dépannage](#dépannage)
- [Architecture](#architecture)

## 🏗️ Aperçu du Système

### Fonctionnalités

- ✅ **Authentification sécurisée** (JWT + OAuth Google)
- ✅ **Gestion complète des tâches** (CRUD, catégories, priorités)
- ✅ **Calendrier interactif** avec vues multiples
- ✅ **Interface moderne** et responsive
- ✅ **API RESTful** complète
- ✅ **Restriction par IP** pour la sécurité
- ✅ **SSL/HTTPS** avec Let's Encrypt
- ✅ **Monitoring** et logs
- ✅ **Sauvegardes automatiques**

### Stack Technologique

- **Frontend**: HTML5, CSS3, JavaScript (Vanilla)
- **Backend**: Node.js, Express.js
- **Base de données**: PostgreSQL
- **Cache**: Redis
- **Authentification**: JWT, Passport.js, Google OAuth2
- **Reverse Proxy**: Nginx
- **Conteneurisation**: Docker, Docker Compose
- **SSL**: Let's Encrypt / Certificats auto-signés

## 🔧 Prérequis

### Système

- **OS**: Linux (Ubuntu/Debian recommandé), macOS, Windows avec WSL2
- **RAM**: Minimum 2GB, Recommandé 4GB+
- **Stockage**: Minimum 5GB libre
- **Réseau**: Ports 80, 443 ouverts (si accès externe)

### Logiciels Requis

```bash
# Docker et Docker Compose
curl -fsSL https://get.docker.com -o get-docker.sh
sudo sh get-docker.sh
sudo usermod -aG docker $USER

# Docker Compose
sudo curl -L "https://github.com/docker/compose/releases/latest/download/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
sudo chmod +x /usr/local/bin/docker-compose

# Outils additionnels
sudo apt update
sudo apt install -y curl wget openssl git
```

### Configuration Google OAuth (Optionnel)

1. Accédez à [Google Cloud Console](https://console.cloud.google.com/)
2. Créez un nouveau projet ou sélectionnez un existant
3. Activez l'API Google+ et l'API OAuth2
4. Créez des identifiants OAuth 2.0:
   - Type: Application Web
   - URIs de redirection autorisées: `https://votre-domaine.com/api/auth/google/callback`
5. Notez le `Client ID` et `Client Secret`

## 🚀 Installation Rapide

### 1. Cloner le Projet

```bash
git clone <votre-repo>
cd todoapp
chmod +x deploy.sh
```

### 2. Déploiement Automatique

```bash
# Mode développement (local)
./deploy.sh --dev

# Mode production avec SSL
./deploy.sh --prod --ssl --domain votre-domaine.com --email votre@email.com

# Mode production sans SSL (pour tests)
./deploy.sh --prod
```

### 3. Configuration Post-Installation

```bash
# Éditer les variables d'environnement
nano .env

# Configurer les IPs autorisées
nano nginx/allowed_ips.conf

# Redémarrer les services
docker-compose restart
```

## ⚙️ Configuration Détaillée

### Variables d'Environnement (.env)

```bash
# Base de données
DB_PASSWORD=VotreMotDePasseSecurise123!
POSTGRES_PASSWORD=VotreMotDePasseSecurise123!

# JWT Secrets (générés automatiquement)
JWT_SECRET=votre-jwt-secret-super-securise-256-bits-minimum
JWT_REFRESH_SECRET=votre-refresh-secret-different-du-jwt-secret

# Google OAuth
GOOGLE_CLIENT_ID=votre-google-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=votre-google-client-secret

# Redis
REDIS_PASSWORD=VotreRedisPassword123!

# Configuration serveur
NODE_ENV=production
PORT=3000
FRONTEND_URL=https://votre-domaine.com

# Sécurité
RATE_LIMIT_WINDOW=900000
RATE_LIMIT_MAX=100
SESSION_SECRET=votre-session-secret-tres-securise

# Domaine pour les cookies
COOKIE_DOMAIN=votre-domaine.com
```

### Configuration des IPs Autorisées

Éditez `nginx/allowed_ips.conf`:

```nginx
# Localhost
allow 127.0.0.1;
allow ::1;

# Votre réseau local
allow 192.168.1.0/24;

# Vos IPs publiques spécifiques
allow 203.0.113.1;    # Remplacez par votre IP
allow 198.51.100.0/24; # Plage d'IPs de votre FAI

# Autres IPs autorisées
# allow 192.0.2.1;
```

### Configuration SSL

#### Let's Encrypt (Production)

```bash
# Installation de Certbot
sudo apt install certbot

# Génération automatique lors du déploiement
./deploy.sh --prod --ssl --domain votre-domaine.com --email admin@votre-domaine.com
```

#### Certificats Auto-signés (Développement)

Les certificats sont générés automatiquement lors du déploiement avec `--ssl`.

#### Renouvellement Automatique

```bash
# Ajouter au crontab
0 12 * * * /usr/bin/certbot renew --quiet && docker-compose restart nginx
```

## 🔒 Sécurité

### Mesures Implémentées

1. **Restriction IP** via Nginx
2. **Rate Limiting** sur toutes les routes
3. **Headers de sécurité** (CSP, X-Frame-Options, etc.)
4. **Validation des entrées** côté serveur
5. **Hashage sécurisé** des mots de passe (bcrypt)
6. **Sessions sécurisées** avec Redis
7. **Tokens JWT** avec expiration
8. **HTTPS forcé** en production

### Configuration Firewall

```bash
# UFW (Ubuntu)
sudo ufw enable
sudo ufw allow 22    # SSH
sudo ufw allow 80    # HTTP
sudo ufw allow 443   # HTTPS

# Bloquer tout le reste
sudo ufw default deny incoming
sudo ufw default allow outgoing
```

### Gestion des Secrets

```bash
# Changer les mots de passe par défaut
nano .env

# Permissions restrictives
chmod 600 .env
chmod 600 nginx/ssl/*
```

### Surveillance de Sécurité

```bash
# Logs d'authentification
tail -f backend/logs/security.log

# Tentatives de connexion
grep "failed" backend/logs/app.log

# Monitoring automatique
./monitor_services.sh
```

## 🛠️ Maintenance

### Scripts de Gestion

```bash
# Vérifier l'état des services
./monitor_services.sh

# Sauvegarder les données
./backup.sh

# Restaurer depuis une sauvegarde
./restore.sh backups/database_20240101_120000.sql.gz

# Rotation des logs
./rotate_logs.sh
```

### Tâches Cron Automatiques

```bash
# Installer les tâches cron
crontab todo_crontab

# Vérifier les tâches installées
crontab -l
```

### Mise à Jour de l'Application

```bash
# Sauvegarder avant mise à jour
./backup.sh

# Arrêter les services
docker-compose down

# Mettre à jour le code
git pull origin main

# Reconstruire et redémarrer
docker-compose build --no-cache
docker-compose up -d

# Vérifier le bon fonctionnement
./monitor_services.sh
```

### Gestion des Logs

```bash
# Voir les logs en temps réel
docker-compose logs -f

# Logs spécifiques par service
docker-compose logs backend
docker-compose logs nginx
docker-compose logs database

# Analyser les logs d'erreur
grep "ERROR" backend/logs/app.log
```

## 🐛 Dépannage

### Problèmes Courants

#### 1. Les Services ne Démarrent Pas

```bash
# Vérifier l'état des conteneurs
docker-compose ps

# Voir les logs d'erreur
docker-compose logs

# Redémarrer les services
docker-compose restart
```

#### 2. Erreur de Base de Données

```bash
# Vérifier la connexion
docker-compose exec database pg_isready -U todouser -d todoapp

# Se connecter à la base
docker-compose exec database psql -U todouser -d todoapp

# Réinitialiser la base (ATTENTION: perte de données)
docker-compose down -v
docker-compose up -d
```

#### 3. Problèmes d'Authentification Google

```bash
# Vérifier la configuration
grep GOOGLE .env

# Logs d'authentification
docker-compose logs backend | grep -i google

# Tester l'endpoint
curl -I http://localhost/api/auth/google
```

#### 4. Erreurs SSL

```bash
# Vérifier les certificats
openssl x509 -in nginx/ssl/cert.pem -text -noout

# Renouveler Let's Encrypt
certbot renew --force-renewal

# Redémarrer Nginx
docker-compose restart nginx
```

#### 5. Problèmes de Performance

```bash
# Statistiques des conteneurs
docker stats

# Utilisation disque
df -h
du -sh *

# Nettoyer Docker
docker system prune -a
```

### Logs de Débogage

```bash
# Activer les logs détaillés (mode développement)
echo "NODE_ENV=development" >> .env
docker-compose restart backend

# Analyser les requêtes SQL lentes
docker-compose exec database psql -U todouser -d todoapp -c "
SELECT query, mean_time, calls 
FROM pg_stat_statements 
ORDER BY mean_time DESC 
LIMIT 10;"
```

## 🏗️ Architecture

### Diagramme des Services

```
[Client] -> [Nginx] -> [Frontend (Port 80)]
                  \-> [Backend API (Port 3000)] -> [PostgreSQL (Port 5432)]
                                              \-> [Redis (Port 6379)]
```

### Structure des Fichiers

```
todoapp/
├── backend/                 # API Node.js
│   ├── config/             # Configuration (DB, logs, passport)
│   ├── middleware/         # Middlewares (auth, erreurs)
│   ├── routes/            # Routes API (auth, tasks, users)
│   ├── logs/              # Logs applicatifs
│   ├── package.json       # Dépendances Node.js
│   ├── server.js          # Point d'entrée
│   └── Dockerfile         # Image Docker backend
├── frontend/              # Interface utilisateur
│   ├── index.html         # Interface principale
│   ├── styles.css         # Styles CSS
│   ├── app.js            # JavaScript client
│   ├── nginx.conf        # Config Nginx frontend
│   └── Dockerfile        # Image Docker frontend
├── nginx/                # Configuration Nginx
│   ├── nginx.conf        # Configuration principale
│   ├── allowed_ips.conf  # IPs autorisées
│   └── ssl/             # Certificats SSL
├── database/            # Base de données
│   └── init.sql         # Schema initial
├── logs/               # Logs système
├── backups/           # Sauvegardes
├── docker-compose.yml # Orchestration
├── .env              # Variables d'environnement
├── deploy.sh         # Script de déploiement
└── README.md         # Ce guide
```

### Ports et Services

| Service    | Port Interne | Port Externe | Description |
|------------|--------------|--------------|-------------|
| Nginx      | 80, 443      | 80, 443      | Reverse proxy |
| Backend    | 3000         | -            | API Node.js |
| Frontend   | 80           | -            | Interface web |
| PostgreSQL | 5432         | -            | Base de données |
| Redis      | 6379         | -            | Cache/Sessions |

### Flux de Données

1. **Authentification**: Client -> Nginx -> Backend -> PostgreSQL
2. **Tâches**: Client -> Nginx -> Backend -> PostgreSQL + Redis (cache)
3. **Fichiers statiques**: Client -> Nginx -> Frontend
4. **Sessions**: Backend -> Redis
5. **Logs**: Tous services -> Fichiers logs

## 📱 Utilisation

### Première Connexion

1. Accédez à `https://votre-domaine.com`
2. Créez un compte ou connectez-vous avec Google
3. Commencez à ajouter vos tâches !

### Fonctionnalités Principales

- **Gestion des tâches**: Créer, modifier, supprimer, marquer comme terminée
- **Catégories**: Organiser par catégories personnalisables
- **Priorités**: 4 niveaux de priorité
- **Calendrier**: Vue mensuelle, hebdomadaire, journalière
- **Filtres**: Par catégorie, statut, priorité
- **Statistiques**: Tableau de bord avec métriques

## 🤝 Support

### Ressources

- **Documentation API**: `https://votre-domaine.com/api/docs`
- **Logs**: Consultez les fichiers dans `/logs`
- **Monitoring**: Utilisez `./monitor_services.sh`

### Problèmes Connus

1. **Google OAuth**: Nécessite une configuration manuelle
2. **Let's Encrypt**: Limite de 5 certificats par semaine
3. **Performance**: Optimisé pour ~1000 utilisateurs simultanés

## 📄 Licence

Ce projet est sous licence MIT. Voir le fichier LICENSE pour plus de détails.

---

**🎉 Félicitations ! Votre Todo App Pro est maintenant opérationnelle et sécurisée !**

Pour toute question, consultez les logs ou utilisez les scripts de monitoring fournis.