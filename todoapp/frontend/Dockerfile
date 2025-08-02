# Frontend Dockerfile pour Todo App
FROM nginx:alpine AS base

# Installation des outils nécessaires
RUN apk add --no-cache \
    curl \
    tzdata

# Stage de développement
FROM node:18-alpine AS development
WORKDIR /app
COPY . .
RUN npm install -g http-server
EXPOSE 8080
CMD ["http-server", ".", "-p", "8080", "-c-1"]

# Stage de build
FROM base AS build
WORKDIR /usr/src/app

# Copier les fichiers source
COPY . .

# Optimiser les fichiers (minification basique)
RUN sed -i 's/\/\*.*\*\///g' styles.css && \
    sed -i '/^\s*$/d' styles.css && \
    sed -i '/console\./d' app.js

# Stage de production
FROM nginx:alpine AS production

# Installation des dépendances système
RUN apk add --no-cache \
    curl \
    tzdata \
    && rm -rf /var/cache/apk/*

# Copier les fichiers optimisés
COPY --from=build /usr/src/app /usr/share/nginx/html

# Copier la configuration nginx personnalisée
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Supprimer la configuration par défaut
RUN rm -f /etc/nginx/conf.d/default.conf.bak

# Créer un utilisateur non-root
RUN addgroup -g 1001 -S nginx-user && \
    adduser -S nginx-user -u 1001 -G nginx-user

# Permissions correctes
RUN chown -R nginx-user:nginx-user /usr/share/nginx/html && \
    chown -R nginx-user:nginx-user /var/cache/nginx && \
    chown -R nginx-user:nginx-user /var/log/nginx && \
    chown -R nginx-user:nginx-user /etc/nginx/conf.d && \
    touch /var/run/nginx.pid && \
    chown -R nginx-user:nginx-user /var/run/nginx.pid

# Configuration de sécurité nginx
RUN sed -i 's/user nginx/user nginx-user/' /etc/nginx/nginx.conf

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
    CMD curl -f http://localhost/ || exit 1

# Utiliser l'utilisateur non-root
USER nginx-user

# Exposition du port
EXPOSE 80

# Configuration des variables d'environnement
ENV NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx/conf.d

# Commande de démarrage
CMD ["nginx", "-g", "daemon off;"]

# Métadonnées
LABEL maintainer="votre-email@example.com"
LABEL version="1.0.0"
LABEL description="Frontend pour l'application Todo Pro"