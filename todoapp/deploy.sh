#!/bin/bash

# Script de déploiement automatisé pour Todo App Pro
# Usage: ./deploy.sh [--dev|--prod] [--ssl]

set -e

# Couleurs pour les messages
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Variables par défaut
ENVIRONMENT="dev"
ENABLE_SSL=false
DOMAIN=""
EMAIL=""
PROJECT_NAME="todoapp"

# Fonctions utilitaires
log_info() {
    echo -e "${BLUE}[INFO]${NC} $1"
}

log_success() {
    echo -e "${GREEN}[SUCCESS]${NC} $1"
}

log_warning() {
    echo -e "${YELLOW}[WARNING]${NC} $1"
}

log_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Vérification des prérequis
check_prerequisites() {
    log_info "Vérification des prérequis..."
    
    # Vérifier Docker
    if ! command -v docker &> /dev/null; then
        log_error "Docker n'est pas installé. Veuillez installer Docker."
        exit 1
    fi
    
    # Vérifier Docker Compose
    if ! command -v docker-compose &> /dev/null; then
        log_error "Docker Compose n'est pas installé. Veuillez installer Docker Compose."
        exit 1
    fi
    
    # Vérifier les permissions Docker
    if ! docker ps &> /dev/null; then
        log_error "Impossible d'accéder à Docker. Vérifiez les permissions."
        exit 1
    fi
    
    # Vérifier openssl pour SSL
    if [ "$ENABLE_SSL" = true ] && ! command -v openssl &> /dev/null; then
        log_error "OpenSSL n'est pas installé et est requis pour SSL."
        exit 1
    fi
    
    log_success "Tous les prérequis sont satisfaits"
}

# Configuration des variables d'environnement
setup_environment() {
    log_info "Configuration de l'environnement..."
    
    if [ ! -f .env ]; then
        log_info "Création du fichier .env..."
        
        # Génération de secrets sécurisés
        DB_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)
        JWT_SECRET=$(openssl rand -base64 64 | tr -d "=+/" | cut -c1-64)
        JWT_REFRESH_SECRET=$(openssl rand -base64 64 | tr -d "=+/" | cut -c1-64)
        REDIS_PASSWORD=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-25)
        SESSION_SECRET=$(openssl rand -base64 32 | tr -d "=+/" | cut -c1-32)
        
        cat > .env << EOF
# Base de données
DB_PASSWORD=${DB_PASSWORD}
POSTGRES_PASSWORD=${DB_PASSWORD}

# JWT Secrets
JWT_SECRET=${JWT_SECRET}
JWT_REFRESH_SECRET=${JWT_REFRESH_SECRET}

# Google OAuth (à configurer)
GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-google-client-secret

# Redis
REDIS_PASSWORD=${REDIS_PASSWORD}

# Configuration serveur
NODE_ENV=${ENVIRONMENT}
PORT=3000
FRONTEND_URL=https://${DOMAIN:-localhost}

# Sécurité
RATE_LIMIT_WINDOW=900000
RATE_LIMIT_MAX=100
SESSION_SECRET=${SESSION_SECRET}

# Domaine pour les cookies
COOKIE_DOMAIN=${DOMAIN:-localhost}
EOF
        
        log_success "Fichier .env créé avec des secrets générés automatiquement"
        log_warning "IMPORTANT: Configurez GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET dans le fichier .env"
    else
        log_info "Fichier .env existant trouvé"
    fi
}

# Configuration des IPs autorisées
setup_ip_whitelist() {
    log_info "Configuration de la liste des IPs autorisées..."
    
    if [ ! -f nginx/allowed_ips.conf ]; then
        # Obtenir l'IP publique actuelle
        PUBLIC_IP=$(curl -s https://ipv4.icanhazip.com/ || echo "")
        LOCAL_IP=$(hostname -I | awk '{print $1}' || echo "")
        
        cat > nginx/allowed_ips.conf << EOF
# Configuration des IPs autorisées
# Ajoutez vos IPs ici

# Localhost (pour les tests)
allow 127.0.0.1;
allow ::1;

# Réseau local
allow 192.168.0.0/16;
allow 10.0.0.0/8;
allow 172.16.0.0/12;

EOF
        
        if [ -n "$PUBLIC_IP" ]; then
            echo "# Votre IP publique actuelle" >> nginx/allowed_ips.conf
            echo "allow $PUBLIC_IP;" >> nginx/allowed_ips.conf
        fi
        
        if [ -n "$LOCAL_IP" ]; then
            echo "# Votre IP locale actuelle" >> nginx/allowed_ips.conf
            echo "allow $LOCAL_IP;" >> nginx/allowed_ips.conf
        fi
        
        cat >> nginx/allowed_ips.conf << EOF

# Ajoutez d'autres IPs autorisées ici
# allow 203.0.113.1;    # Exemple IP
# allow 198.51.100.0/24; # Exemple plage

# Bloquer tout le reste (déjà défini dans nginx.conf)
EOF
        
        log_success "Configuration IP créée avec votre IP actuelle: $PUBLIC_IP"
        log_warning "Modifiez nginx/allowed_ips.conf pour ajouter d'autres IPs autorisées"
    else
        log_info "Configuration IP existante trouvée"
    fi
}

# Génération des certificats SSL
generate_ssl_certificates() {
    if [ "$ENABLE_SSL" = true ]; then
        log_info "Génération des certificats SSL..."
        
        mkdir -p nginx/ssl
        
        if [ -n "$DOMAIN" ]; then
            # Certificat Let's Encrypt (production)
            if command -v certbot &> /dev/null; then
                log_info "Génération du certificat Let's Encrypt pour $DOMAIN..."
                certbot certonly --standalone --non-interactive --agree-tos --email "$EMAIL" -d "$DOMAIN"
                
                # Copier les certificats
                cp "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" nginx/ssl/cert.pem
                cp "/etc/letsencrypt/live/$DOMAIN/privkey.pem" nginx/ssl/key.pem
            else
                log_warning "Certbot non installé, génération d'un certificat auto-signé..."
                generate_self_signed_cert
            fi
        else
            log_warning "Aucun domaine spécifié, génération d'un certificat auto-signé..."
            generate_self_signed_cert
        fi
        
        log_success "Certificats SSL générés"
    fi
}

generate_self_signed_cert() {
    openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
        -keyout nginx/ssl/key.pem \
        -out nginx/ssl/cert.pem \
        -subj "/C=FR/ST=France/L=City/O=TodoApp/CN=${DOMAIN:-localhost}"
}

# Construction et démarrage des conteneurs
deploy_containers() {
    log_info "Construction et démarrage des conteneurs..."
    
    # Arrêter les conteneurs existants
    docker-compose down --remove-orphans 2>/dev/null || true
    
    # Nettoyer les images obsolètes
    docker system prune -f
    
    # Construire les images
    if [ "$ENVIRONMENT" = "prod" ]; then
        log_info "Construction en mode production..."
        docker-compose -f docker-compose.yml build --no-cache
    else
        log_info "Construction en mode développement..."
        docker-compose build
    fi
    
    # Démarrer les services
    log_info "Démarrage des services..."
    docker-compose up -d
    
    # Attendre que les services soient prêts
    log_info "Attente de la disponibilité des services..."
    
    # Attendre PostgreSQL
    local max_attempts=30
    local attempt=1
    while [ $attempt -le $max_attempts ]; do
        if docker-compose exec -T database pg_isready -U todouser -d todoapp &>/dev/null; then
            log_success "Base de données prête"
            break
        fi
        log_info "Attente de la base de données... ($attempt/$max_attempts)"
        sleep 2
        ((attempt++))
    done
    
    if [ $attempt -gt $max_attempts ]; then
        log_error "Timeout: La base de données n'est pas prête"
        exit 1
    fi
    
    # Attendre le backend
    attempt=1
    while [ $attempt -le $max_attempts ]; do
        if curl -f http://localhost/api/health &>/dev/null; then
            log_success "Backend prêt"
            break
        fi
        log_info "Attente du backend... ($attempt/$max_attempts)"
        sleep 2
        ((attempt++))
    done
    
    if [ $attempt -gt $max_attempts ]; then
        log_error "Timeout: Le backend n'est pas prêt"
        exit 1
    fi
    
    log_success "Tous les services sont opérationnels"
}

# Configuration des logs et monitoring
setup_monitoring() {
    log_info "Configuration du monitoring et des logs..."
    
    # Créer les dossiers de logs
    mkdir -p logs/nginx
    mkdir -p backend/logs
    
    # Script de rotation des logs
    cat > rotate_logs.sh << 'EOF'
#!/bin/bash
# Script de rotation des logs

LOG_DIR="./logs"
BACKUP_DIR="./logs/backup"
DATE=$(date +%Y%m%d)

mkdir -p "$BACKUP_DIR"

# Rotation des logs nginx
if [ -f "$LOG_DIR/nginx/access.log" ]; then
    mv "$LOG_DIR/nginx/access.log" "$BACKUP_DIR/access_$DATE.log"
    docker-compose exec nginx nginx -s reopen
fi

if [ -f "$LOG_DIR/nginx/error.log" ]; then
    mv "$LOG_DIR/nginx/error.log" "$BACKUP_DIR/error_$DATE.log"
    docker-compose exec nginx nginx -s reopen
fi

# Nettoyer les logs de plus de 30 jours
find "$BACKUP_DIR" -name "*.log" -type f -mtime +30 -delete

echo "Rotation des logs terminée"
EOF
    
    chmod +x rotate_logs.sh
    
    # Script de monitoring des services
    cat > monitor_services.sh << 'EOF'
#!/bin/bash
# Script de monitoring des services

check_service() {
    local service=$1
    local url=$2
    
    if curl -f -s "$url" > /dev/null; then
        echo "✅ $service: OK"
        return 0
    else
        echo "❌ $service: ERREUR"
        return 1
    fi
}

echo "=== Monitoring des services Todo App ==="
echo "Date: $(date)"
echo

# Vérifier les services
check_service "Frontend" "http://localhost/"
check_service "Backend" "http://localhost/api/health"
check_service "Nginx" "http://localhost/health"

# Vérifier les conteneurs Docker
echo
echo "=== État des conteneurs ==="
docker-compose ps

# Statistiques d'utilisation
echo
echo "=== Utilisation des ressources ==="
docker stats --no-stream --format "table {{.Container}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.NetIO}}"
EOF
    
    chmod +x monitor_services.sh
    
    log_success "Scripts de monitoring créés"
}

# Configuration des sauvegardes
setup_backup() {
    log_info "Configuration des sauvegardes..."
    
    mkdir -p backups
    
    cat > backup.sh << 'EOF'
#!/bin/bash
# Script de sauvegarde automatique

BACKUP_DIR="./backups"
DATE=$(date +%Y%m%d_%H%M%S)
DB_CONTAINER="todo_database"

mkdir -p "$BACKUP_DIR"

echo "Début de la sauvegarde: $(date)"

# Sauvegarde de la base de données
echo "Sauvegarde de la base de données..."
docker-compose exec -T database pg_dump -U todouser -d todoapp > "$BACKUP_DIR/database_$DATE.sql"

if [ $? -eq 0 ]; then
    echo "✅ Sauvegarde de la base de données réussie"
    gzip "$BACKUP_DIR/database_$DATE.sql"
else
    echo "❌ Erreur lors de la sauvegarde de la base de données"
fi

# Sauvegarde des fichiers de configuration
echo "Sauvegarde des configurations..."
tar -czf "$BACKUP_DIR/config_$DATE.tar.gz" \
    .env \
    nginx/allowed_ips.conf \
    nginx/nginx.conf \
    docker-compose.yml

if [ $? -eq 0 ]; then
    echo "✅ Sauvegarde des configurations réussie"
else
    echo "❌ Erreur lors de la sauvegarde des configurations"
fi

# Nettoyer les sauvegardes anciennes (garder 30 jours)
find "$BACKUP_DIR" -name "*.sql.gz" -type f -mtime +30 -delete
find "$BACKUP_DIR" -name "*.tar.gz" -type f -mtime +30 -delete

echo "Sauvegarde terminée: $(date)"
EOF
    
    chmod +x backup.sh
    
    # Script de restauration
    cat > restore.sh << 'EOF'
#!/bin/bash
# Script de restauration

if [ -z "$1" ]; then
    echo "Usage: ./restore.sh <fichier_sauvegarde.sql.gz>"
    echo "Fichiers disponibles:"
    ls -la backups/*.sql.gz 2>/dev/null || echo "Aucune sauvegarde trouvée"
    exit 1
fi

BACKUP_FILE="$1"

if [ ! -f "$BACKUP_FILE" ]; then
    echo "Fichier de sauvegarde non trouvé: $BACKUP_FILE"
    exit 1
fi

echo "⚠️  ATTENTION: Cette opération va remplacer toutes les données actuelles"
read -p "Êtes-vous sûr de vouloir continuer? (oui/non): " confirm

if [ "$confirm" != "oui" ]; then
    echo "Restauration annulée"
    exit 0
fi

echo "Début de la restauration..."

# Arrêter l'application
docker-compose stop backend

# Restaurer la base de données
echo "Restauration de la base de données..."
gunzip -c "$BACKUP_FILE" | docker-compose exec -T database psql -U todouser -d todoapp

if [ $? -eq 0 ]; then
    echo "✅ Restauration réussie"
    # Redémarrer l'application
    docker-compose start backend
else
    echo "❌ Erreur lors de la restauration"
    exit 1
fi

echo "Restauration terminée"
EOF
    
    chmod +x restore.sh
    
    log_success "Scripts de sauvegarde créés"
}

# Affichage des informations de déploiement
show_deployment_info() {
    log_success "🎉 Déploiement terminé avec succès!"
    echo
    echo "=== INFORMATIONS DE DÉPLOIEMENT ==="
    echo
    log_info "URLs d'accès:"
    if [ "$ENABLE_SSL" = true ]; then
        echo "  Frontend: https://${DOMAIN:-localhost}"
        echo "  API:      https://${DOMAIN:-localhost}/api"
    else
        echo "  Frontend: http://localhost"
        echo "  API:      http://localhost/api"
    fi
    echo
    log_info "Services Docker:"
    docker-compose ps
    echo
    log_info "Scripts disponibles:"
    echo "  ./monitor_services.sh  - Vérifier l'état des services"
    echo "  ./backup.sh           - Sauvegarder les données"
    echo "  ./restore.sh          - Restaurer les données"
    echo "  ./rotate_logs.sh      - Rotation des logs"
    echo
    log_warning "Actions requises:"
    echo "  1. Configurez GOOGLE_CLIENT_ID et GOOGLE_CLIENT_SECRET dans .env"
    echo "  2. Modifiez nginx/allowed_ips.conf pour autoriser vos IPs"
    echo "  3. Configurez une tâche cron pour les sauvegardes automatiques"
    echo
    if [ "$ENVIRONMENT" = "prod" ]; then
        log_warning "⚠️  Mode PRODUCTION actif:"
        echo "  - Assurez-vous que les certificats SSL sont valides"
        echo "  - Configurez un firewall approprié"
        echo "  - Activez la surveillance des logs"
    fi
}

# Configuration d'une tâche cron pour les sauvegardes
setup_cron() {
    log_info "Configuration des tâches cron..."
    
    # Créer le fichier crontab
    cat > todo_crontab << EOF
# Sauvegardes quotidiennes à 2h du matin
0 2 * * * cd $(pwd) && ./backup.sh >> logs/backup.log 2>&1

# Rotation des logs tous les dimanches à 1h
0 1 * * 0 cd $(pwd) && ./rotate_logs.sh >> logs/rotation.log 2>&1

# Monitoring toutes les 15 minutes
*/15 * * * * cd $(pwd) && ./monitor_services.sh >> logs/monitoring.log 2>&1
EOF
    
    log_info "Fichier crontab créé: todo_crontab"
    log_info "Pour l'installer: crontab todo_crontab"
}

# Fonction principale
main() {
    echo "🚀 Déploiement de Todo App Pro"
    echo "================================="
    echo
    
    # Analyse des arguments
    while [[ $# -gt 0 ]]; do
        case $1 in
            --prod)
                ENVIRONMENT="production"
                shift
                ;;
            --dev)
                ENVIRONMENT="development"
                shift
                ;;
            --ssl)
                ENABLE_SSL=true
                shift
                ;;
            --domain)
                DOMAIN="$2"
                shift 2
                ;;
            --email)
                EMAIL="$2"
                shift 2
                ;;
            -h|--help)
                echo "Usage: $0 [OPTIONS]"
                echo "Options:"
                echo "  --prod              Mode production"
                echo "  --dev               Mode développement (défaut)"
                echo "  --ssl               Activer SSL"
                echo "  --domain DOMAIN     Domaine pour SSL"
                echo "  --email EMAIL       Email pour Let's Encrypt"
                echo "  -h, --help          Afficher cette aide"
                exit 0
                ;;
            *)
                log_error "Option inconnue: $1"
                exit 1
                ;;
        esac
    done
    
    # Validation
    if [ "$ENABLE_SSL" = true ] && [ -z "$DOMAIN" ]; then
        log_error "Un domaine est requis pour SSL (--domain)"
        exit 1
    fi
    
    if [ "$ENABLE_SSL" = true ] && [ -z "$EMAIL" ] && command -v certbot &> /dev/null; then
        log_error "Un email est requis pour Let's Encrypt (--email)"
        exit 1
    fi
    
    log_info "Configuration:"
    echo "  - Environnement: $ENVIRONMENT"
    echo "  - SSL: $ENABLE_SSL"
    [ -n "$DOMAIN" ] && echo "  - Domaine: $DOMAIN"
    [ -n "$EMAIL" ] && echo "  - Email: $EMAIL"
    echo
    
    # Exécution des étapes
    check_prerequisites
    setup_environment
    setup_ip_whitelist
    generate_ssl_certificates
    deploy_containers
    setup_monitoring
    setup_backup
    setup_cron
    show_deployment_info
}

# Gestion des signaux
trap 'log_error "Déploiement interrompu"; exit 1' INT TERM

# Point d'entrée
main "$@"