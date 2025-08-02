-- Création de la base de données et des tables

-- Extension pour UUID
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Table des utilisateurs
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255), -- NULL pour les utilisateurs Google OAuth
    first_name VARCHAR(100) NOT NULL,
    last_name VARCHAR(100) NOT NULL,
    google_id VARCHAR(255) UNIQUE, -- Pour l'authentification Google
    avatar_url VARCHAR(500),
    is_verified BOOLEAN DEFAULT FALSE,
    verification_token VARCHAR(255),
    reset_token VARCHAR(255),
    reset_token_expires TIMESTAMP,
    last_login TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table des sessions (refresh tokens)
CREATE TABLE user_sessions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token_hash VARCHAR(255) NOT NULL,
    device_info JSONB,
    ip_address INET,
    expires_at TIMESTAMP NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    last_used TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table des tâches
CREATE TABLE tasks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(500) NOT NULL,
    description TEXT,
    category VARCHAR(50) NOT NULL DEFAULT 'personnel',
    priority INTEGER DEFAULT 1, -- 1: faible, 2: moyenne, 3: haute, 4: urgente
    is_completed BOOLEAN DEFAULT FALSE,
    deadline DATE,
    completed_at TIMESTAMP,
    color VARCHAR(7) DEFAULT '#6366f1', -- Code couleur hexadécimal
    position INTEGER DEFAULT 0, -- Pour l'ordre des tâches
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table des catégories personnalisées
CREATE TABLE categories (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    icon VARCHAR(50) DEFAULT '📋',
    color VARCHAR(7) DEFAULT '#6366f1',
    is_system BOOLEAN DEFAULT FALSE, -- Pour les catégories par défaut
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, name)
);

-- Table des tentatives de connexion (sécurité)
CREATE TABLE login_attempts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    ip_address INET NOT NULL,
    email VARCHAR(255),
    success BOOLEAN DEFAULT FALSE,
    attempted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    user_agent TEXT
);

-- Index pour les performances
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_google_id ON users(google_id);
CREATE INDEX idx_tasks_user_id ON tasks(user_id);
CREATE INDEX idx_tasks_category ON tasks(category);
CREATE INDEX idx_tasks_deadline ON tasks(deadline);
CREATE INDEX idx_tasks_completed ON tasks(is_completed);
CREATE INDEX idx_sessions_user_id ON user_sessions(user_id);
CREATE INDEX idx_sessions_expires ON user_sessions(expires_at);
CREATE INDEX idx_login_attempts_ip ON login_attempts(ip_address);
CREATE INDEX idx_login_attempts_email ON login_attempts(email);
CREATE INDEX idx_login_attempts_time ON login_attempts(attempted_at);

-- Fonction pour mettre à jour updated_at automatiquement
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Triggers pour updated_at
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_tasks_updated_at BEFORE UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Insertion des catégories par défaut
INSERT INTO categories (id, user_id, name, icon, color, is_system) VALUES
(uuid_generate_v4(), '00000000-0000-0000-0000-000000000000', 'urgent', '🚨', '#ef4444', TRUE),
(uuid_generate_v4(), '00000000-0000-0000-0000-000000000000', 'journalier', '📅', '#3b82f6', TRUE),
(uuid_generate_v4(), '00000000-0000-0000-0000-000000000000', 'projet', '💼', '#8b5cf6', TRUE),
(uuid_generate_v4(), '00000000-0000-0000-0000-000000000000', 'personnel', '👤', '#10b981', TRUE),
(uuid_generate_v4(), '00000000-0000-0000-0000-000000000000', 'travail', '💻', '#f59e0b', TRUE),
(uuid_generate_v4(), '00000000-0000-0000-0000-000000000000', 'sante', '🏥', '#ec4899', TRUE),
(uuid_generate_v4(), '00000000-0000-0000-0000-000000000000', 'loisir', '🎮', '#06b6d4', TRUE);

-- Fonction de nettoyage automatique des sessions expirées
CREATE OR REPLACE FUNCTION cleanup_expired_sessions()
RETURNS VOID AS $$
BEGIN
    DELETE FROM user_sessions WHERE expires_at < CURRENT_TIMESTAMP;
    DELETE FROM login_attempts WHERE attempted_at < CURRENT_TIMESTAMP - INTERVAL '7 days';
END;
$$ LANGUAGE plpgsql;

-- Vue pour les statistiques utilisateur
CREATE VIEW user_stats AS
SELECT 
    u.id as user_id,
    u.email,
    COUNT(t.id) as total_tasks,
    COUNT(CASE WHEN t.is_completed = TRUE THEN 1 END) as completed_tasks,
    COUNT(CASE WHEN t.is_completed = FALSE THEN 1 END) as pending_tasks,
    COUNT(CASE WHEN t.category = 'urgent' AND t.is_completed = FALSE THEN 1 END) as urgent_tasks,
    COUNT(CASE WHEN t.deadline < CURRENT_DATE AND t.is_completed = FALSE THEN 1 END) as overdue_tasks
FROM users u
LEFT JOIN tasks t ON u.id = t.user_id
GROUP BY u.id, u.email;