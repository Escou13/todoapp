# Backend Dockerfile pour Todo App
FROM node:18-alpine AS base

# Installation des dépendances système
RUN apk add --no-cache \
    dumb-init \
    curl \
    postgresql-client \
    tzdata

# Création de l'utilisateur non-root
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodeuser -u 1001

# Définition du répertoire de travail
WORKDIR /app

# Copie des fichiers de dépendances
COPY package*.json ./

# Stage de développement
FROM base AS development
ENV NODE_ENV=development
RUN npm ci --include=dev
COPY . .
RUN chown -R nodeuser:nodejs /app
USER nodeuser
EXPOSE 3000
CMD ["dumb-init", "npm", "run", "dev"]

# Stage de build pour la production
FROM base AS build
ENV NODE_ENV=production

# Installation des dépendances de production uniquement
RUN npm ci --only=production && \
    npm cache clean --force

# Copie du code source
COPY . .

# Nettoyage des fichiers non nécessaires
RUN rm -rf \
    tests/ \
    *.test.js \
    *.spec.js \
    .git \
    .gitignore \
    README.md \
    docker-compose.yml

# Stage de production
FROM node:18-alpine AS production

# Réinstallation des dépendances système pour la production
RUN apk add --no-cache \
    dumb-init \
    curl \
    postgresql-client \
    tzdata

# Création de l'utilisateur
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodeuser -u 1001

# Configuration de l'environnement
ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=1024"

WORKDIR /app

# Copie des fichiers depuis le stage de build
COPY --from=build --chown=nodeuser:nodejs /app .

# Création des dossiers nécessaires
RUN mkdir -p /app/logs && \
    chown -R nodeuser:nodejs /app/logs

# Configuration des permissions
USER nodeuser

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD curl -f http://localhost:3000/health || exit 1

# Exposition du port
EXPOSE 3000

# Signal handling avec dumb-init
ENTRYPOINT ["dumb-init", "--"]

# Commande de démarrage
CMD ["node", "server.js"]

# Métadonnées
LABEL maintainer="votre-email@example.com"
LABEL version="1.0.0"
LABEL description="Backend sécurisé pour l'application Todo"