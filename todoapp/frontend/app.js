// Configuration globale
const API_BASE_URL = window.location.origin + '/api';
const GOOGLE_CLIENT_ID = 'VOTRE_GOOGLE_CLIENT_ID'; // À remplacer

// État global de l'application
let currentUser = null;
let tasks = [];
let categories = [];
let currentFilters = {
    category: 'all',
    status: 'all',
    priority: 'all'
};
let currentView = 'list';
let currentCalendarDate = new Date();
let calendarView = 'month';

// Initialisation de l'application
document.addEventListener('DOMContentLoaded', async () => {
    try {
        showLoader();
        await initializeApp();
    } catch (error) {
        console.error('Erreur lors de l\'initialisation:', error);
        showToast('Erreur lors du chargement de l\'application', 'error');
    } finally {
        hideLoader();
    }
});

// Initialisation principale
async function initializeApp() {
    // Vérifier l'authentification
    const isAuthenticated = await checkAuthentication();
    
    if (isAuthenticated) {
        await loadUserData();
        showApp();
        setupEventListeners();
        await loadTasks();
        await loadCategories();
        updateCalendar();
    } else {
        showAuth();
        setupAuthEventListeners();
    }
}

// =============================================================================
// GESTION DE L'AUTHENTIFICATION
// =============================================================================

async function checkAuthentication() {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/me`, {
            credentials: 'include'
        });
        
        if (response.ok) {
            const data = await response.json();
            currentUser = data.user;
            return true;
        }
        
        return false;
    } catch (error) {
        console.error('Erreur de vérification d\'authentification:', error);
        return false;
    }
}

async function login(email, password) {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/login`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({ email, password })
        });
        
        const data = await response.json();
        
        if (response.ok) {
            currentUser = data.user;
            await loadUserData();
            showApp();
            setupEventListeners();
            await loadTasks();
            await loadCategories();
            updateCalendar();
            showToast(`Bienvenue, ${currentUser.firstName} !`, 'success');
        } else {
            throw new Error(data.error || 'Erreur de connexion');
        }
    } catch (error) {
        console.error('Erreur de connexion:', error);
        showToast(error.message, 'error');
        throw error;
    }
}

async function register(userData) {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/register`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(userData)
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showToast('Compte créé avec succès ! Vous pouvez maintenant vous connecter.', 'success');
            showLogin();
        } else {
            throw new Error(data.error || 'Erreur lors de l\'inscription');
        }
    } catch (error) {
        console.error('Erreur d\'inscription:', error);
        showToast(error.message, 'error');
        throw error;
    }
}

async function logout() {
    try {
        await fetch(`${API_BASE_URL}/auth/logout`, {
            method: 'POST',
            credentials: 'include'
        });
        
        currentUser = null;
        tasks = [];
        categories = [];
        
        showAuth();
        setupAuthEventListeners();
        showToast('Déconnexion réussie', 'success');
    } catch (error) {
        console.error('Erreur de déconnexion:', error);
        showToast('Erreur lors de la déconnexion', 'error');
    }
}

// Gestion Google OAuth
function handleGoogleAuth(response) {
    // Cette fonction sera appelée par le callback Google
    console.log('Google Auth Response:', response);
    // Traitement de l'authentification Google
    window.location.href = `${API_BASE_URL}/auth/google`;
}

// =============================================================================
// GESTION DES TÂCHES
// =============================================================================

async function loadTasks(filters = {}) {
    try {
        const queryParams = new URLSearchParams({
            ...currentFilters,
            ...filters
        });
        
        const response = await fetch(`${API_BASE_URL}/tasks?${queryParams}`, {
            credentials: 'include'
        });
        
        if (response.ok) {
            const data = await response.json();
            tasks = data.tasks;
            updateTasksDisplay();
            updateStats(data.stats);
        } else {
            throw new Error('Erreur lors du chargement des tâches');
        }
    } catch (error) {
        console.error('Erreur de chargement des tâches:', error);
        showToast('Erreur lors du chargement des tâches', 'error');
    }
}

async function createTask(taskData) {
    try {
        const response = await fetch(`${API_BASE_URL}/tasks`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify(taskData)
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showToast('Tâche créée avec succès !', 'success');
            await loadTasks();
            updateCalendar();
            clearTaskForm();
        } else {
            throw new Error(data.error || 'Erreur lors de la création de la tâche');
        }
    } catch (error) {
        console.error('Erreur de création de tâche:', error);
        showToast(error.message, 'error');
    }
}

async function updateTask(taskId, updates) {
    try {
        const response = await fetch(`${API_BASE_URL}/tasks/${taskId}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify(updates)
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showToast('Tâche mise à jour !', 'success');
            await loadTasks();
            updateCalendar();
        } else {
            throw new Error(data.error || 'Erreur lors de la mise à jour');
        }
    } catch (error) {
        console.error('Erreur de mise à jour de tâche:', error);
        showToast(error.message, 'error');
    }
}

async function deleteTask(taskId) {
    if (!confirm('Êtes-vous sûr de vouloir supprimer cette tâche ?')) {
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE_URL}/tasks/${taskId}`, {
            method: 'DELETE',
            credentials: 'include'
        });
        
        if (response.ok) {
            showToast('Tâche supprimée !', 'success');
            await loadTasks();
            updateCalendar();
        } else {
            throw new Error('Erreur lors de la suppression');
        }
    } catch (error) {
        console.error('Erreur de suppression de tâche:', error);
        showToast(error.message, 'error');
    }
}

async function toggleTaskComplete(taskId) {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;
    
    await updateTask(taskId, { is_completed: !task.is_completed });
}

// =============================================================================
// GESTION DES CATÉGORIES
// =============================================================================

async function loadCategories() {
    try {
        const response = await fetch(`${API_BASE_URL}/categories`, {
            credentials: 'include'
        });
        
        if (response.ok) {
            const data = await response.json();
            categories = data.categories;
            updateCategoriesDisplay();
            updateCategoryFilters();
            updateTaskFormCategories();
        } else {
            throw new Error('Erreur lors du chargement des catégories');
        }
    } catch (error) {
        console.error('Erreur de chargement des catégories:', error);
        showToast('Erreur lors du chargement des catégories', 'error');
    }
}

async function createCategory(categoryData) {
    try {
        const response = await fetch(`${API_BASE_URL}/categories`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify(categoryData)
        });
        
        const data = await response.json();
        
        if (response.ok) {
            showToast('Catégorie créée avec succès !', 'success');
            await loadCategories();
            closeModal('create-category-modal');
        } else {
            throw new Error(data.error || 'Erreur lors de la création de la catégorie');
        }
    } catch (error) {
        console.error('Erreur de création de catégorie:', error);
        showToast(error.message, 'error');
    }
}

// =============================================================================
// GESTION DE L'INTERFACE UTILISATEUR
// =============================================================================

function showLoader() {
    document.getElementById('global-loader').classList.remove('hide');
}

function hideLoader() {
    document.getElementById('global-loader').classList.add('hide');
}

function showAuth() {
    document.getElementById('auth-container').classList.remove('hidden');
    document.getElementById('app-container').classList.add('hidden');
}

function showApp() {
    document.getElementById('auth-container').classList.add('hidden');
    document.getElementById('app-container').classList.remove('hidden');
}

function showLogin() {
    document.getElementById('login-form').classList.remove('hidden');
    document.getElementById('register-form').classList.add('hidden');
    document.getElementById('forgot-password-form').addClass('hidden');
}

function showRegister() {
    document.getElementById('login-form').classList.add('hidden');
    document.getElementById('register-form').classList.remove('hidden');
    document.getElementById('forgot-password-form').classList.add('hidden');
}

function showForgotPassword() {
    document.getElementById('login-form').classList.add('hidden');
    document.getElementById('register-form').classList.add('hidden');
    document.getElementById('forgot-password-form').classList.remove('hidden');
}

async function loadUserData() {
    if (!currentUser) return;
    
    // Mettre à jour l'affichage du nom d'utilisateur
    const userNameElements = document.querySelectorAll('#user-name, #dropdown-user-name');
    userNameElements.forEach(el => {
        el.textContent = `${currentUser.firstName} ${currentUser.lastName}`;
    });
    
    // Mettre à jour l'email
    const userEmailElement = document.getElementById('dropdown-user-email');
    if (userEmailElement) {
        userEmailElement.textContent = currentUser.email;
    }
    
    // Mettre à jour l'avatar si disponible
    if (currentUser.avatarUrl) {
        const avatarElement = document.getElementById('user-avatar');
        if (avatarElement) {
            avatarElement.src = currentUser.avatarUrl;
        }
    }
}

function updateStats(stats) {
    if (!stats) return;
    
    document.getElementById('completed-count').textContent = stats.completed_tasks || 0;
    document.getElementById('pending-count').textContent = stats.pending_tasks || 0;
    document.getElementById('urgent-count').textContent = stats.urgent_tasks || 0;
}

function updateTasksDisplay() {
    const container = document.getElementById('tasks-container');
    const emptyState = document.getElementById('empty-state');
    
    if (tasks.length === 0) {
        emptyState.classList.remove('hidden');
        return;
    }
    
    emptyState.classList.add('hidden');
    
    const filteredTasks = filterTasks();
    
    if (currentView === 'grid') {
        container.classList.add('grid-view');
    } else {
        container.classList.remove('grid-view');
    }
    
    container.innerHTML = filteredTasks.map(task => createTaskHTML(task)).join('');
}

function filterTasks() {
    return tasks.filter(task => {
        if (currentFilters.category !== 'all' && task.category !== currentFilters.category) {
            return false;
        }
        
        if (currentFilters.status !== 'all') {
            if (currentFilters.status === 'completed' && !task.is_completed) return false;
            if (currentFilters.status === 'pending' && task.is_completed) return false;
        }
        
        if (currentFilters.priority !== 'all' && task.priority != currentFilters.priority) {
            return false;
        }
        
        return true;
    });
}

function createTaskHTML(task) {
    const category = categories.find(c => c.name === task.category);
    const categoryIcon = category ? category.icon : '📋';
    const categoryColor = category ? category.color : '#6366f1';
    
    const priorityLabels = {
        1: 'Faible',
        2: 'Moyenne', 
        3: 'Élevée',
        4: 'Urgente'
    };
    
    const deadlineText = task.deadline 
        ? formatDeadline(task.deadline)
        : null;
    
    const deadlineClass = getDeadlineClass(task.deadline);
    
    return `
        <div class="task-item ${task.is_completed ? 'completed' : ''}" 
             style="border-left-color: ${task.color || categoryColor}"
             data-task-id="${task.id}">
            <div class="task-header">
                <div class="task-content">
                    <div class="task-title">${escapeHtml(task.title)}</div>
                    ${task.description ? `<div class="task-description">${escapeHtml(task.description)}</div>` : ''}
                    
                    <div class="task-meta">
                        <span class="task-category" style="background-color: ${categoryColor}20; color: ${categoryColor}">
                            ${categoryIcon} ${category ? category.name : task.category}
                        </span>
                        <span class="task-priority priority-${task.priority}">
                            ${getPriorityIcon(task.priority)} ${priorityLabels[task.priority]}
                        </span>
                        ${deadlineText ? `<span class="task-deadline ${deadlineClass}">${deadlineText}</span>` : ''}
                    </div>
                </div>
                
                <div class="task-actions">
                    ${!task.is_completed ? `
                        <button class="task-btn complete" onclick="toggleTaskComplete('${task.id}')">
                            <span>✓</span> Terminer
                        </button>
                    ` : `
                        <button class="task-btn complete" onclick="toggleTaskComplete('${task.id}')">
                            <span>↺</span> Rouvrir
                        </button>
                    `}
                    <button class="task-btn edit" onclick="editTask('${task.id}')">
                        <span>✏️</span> Modifier
                    </button>
                    <button class="task-btn delete" onclick="deleteTask('${task.id}')">
                        <span>🗑️</span> Supprimer
                    </button>
                </div>
            </div>
        </div>
    `;
}

function updateCategoriesDisplay() {
    const container = document.getElementById('categories-container');
    if (!container) return;
    
    container.innerHTML = categories.map(category => `
        <div class="category-card" style="border-left-color: ${category.color}">
            <div class="category-header">
                <div class="category-info">
                    <span class="category-icon">${category.icon}</span>
                    <span class="category-name">${category.name}</span>
                </div>
                <div class="category-stats">
                    <div>${category.taskCount} tâche(s)</div>
                    <div>${category.pendingCount} en cours</div>
                </div>
            </div>
            
            ${!category.isSystem ? `
                <div class="category-actions">
                    <button class="btn secondary" onclick="editCategory('${category.id}')">
                        Modifier
                    </button>
                    <button class="btn secondary" onclick="deleteCategory('${category.id}')">
                        Supprimer
                    </button>
                </div>
            ` : ''}
        </div>
    `).join('');
}

function updateCategoryFilters() {
    const container = document.getElementById('category-filters');
    if (!container) return;
    
    const allBtn = container.querySelector('[data-category="all"]');
    container.innerHTML = '';
    container.appendChild(allBtn);
    
    categories.forEach(category => {
        const btn = document.createElement('button');
        btn.className = 'filter-btn';
        btn.setAttribute('data-category', category.name);
        btn.innerHTML = `${category.icon} ${category.name}`;
        btn.onclick = () => setFilter('category', category.name);
        container.appendChild(btn);
    });
}

function updateTaskFormCategories() {
    const select = document.getElementById('task-category');
    if (!select) return;
    
    select.innerHTML = '<option value="">Choisir...</option>';
    
    categories.forEach(category => {
        const option = document.createElement('option');
        option.value = category.name;
        option.textContent = `${category.icon} ${category.name}`;
        select.appendChild(option);
    });
}

// =============================================================================
// GESTION DU CALENDRIER
// =============================================================================

function updateCalendar() {
    const grid = document.getElementById('calendar-grid');
    const title = document.getElementById('calendar-title');
    
    if (!grid || !title) return;
    
    const monthNames = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
        'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
    
    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();
    
    title.textContent = `${monthNames[month]} ${year}`;
    
    if (calendarView === 'month') {
        generateMonthView();
    } else if (calendarView === 'week') {
        generateWeekView();
    } else if (calendarView === 'day') {
        generateDayView();
    }
    
    updateZoomIndicator();
}

function generateMonthView() {
    const grid = document.getElementById('calendar-grid');
    grid.className = 'calendar-grid month-view';
    grid.innerHTML = '';
    
    // En-têtes des jours
    const dayHeaders = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
    dayHeaders.forEach((day, index) => {
        const header = document.createElement('div');
        header.className = 'calendar-day-header';
        header.textContent = day;
        grid.appendChild(header);
    });
    
    // Générer les jours du mois
    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startDate = new Date(firstDay);
    startDate.setDate(startDate.getDate() - firstDay.getDay());
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    for (let i = 0; i < 42; i++) {
        const cellDate = new Date(startDate);
        cellDate.setDate(startDate.getDate() + i);
        
        const dayElement = createCalendarDay(cellDate, month, today);
        grid.appendChild(dayElement);
    }
}

function generateWeekView() {
    const grid = document.getElementById('calendar-grid');
    grid.className = 'calendar-grid week-view';
    grid.innerHTML = '';
    
    const weekStart = getWeekStart(currentCalendarDate);
    const dayHeaders = ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'];
    
    dayHeaders.forEach((day, index) => {
        const header = document.createElement('div');
        header.className = 'calendar-day-header';
        header.textContent = day;
        grid.appendChild(header);
    });
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    for (let i = 0; i < 7; i++) {
        const cellDate = new Date(weekStart);
        cellDate.setDate(weekStart.getDate() + i);
        
        const dayElement = createCalendarDay(cellDate, currentCalendarDate.getMonth(), today);
        grid.appendChild(dayElement);
    }
}

function generateDayView() {
    const grid = document.getElementById('calendar-grid');
    grid.className = 'calendar-grid day-view';
    grid.innerHTML = '';
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    const dayElement = createCalendarDay(currentCalendarDate, currentCalendarDate.getMonth(), today);
    grid.appendChild(dayElement);
}

function createCalendarDay(cellDate, currentMonth, today) {
    const dayElement = document.createElement('div');
    dayElement.className = 'calendar-day';
    
    if (cellDate.getMonth() !== currentMonth && calendarView === 'month') {
        dayElement.classList.add('other-month');
    }
    
    if (cellDate.toDateString() === today.toDateString()) {
        dayElement.classList.add('today');
    }
    
    const dayNumber = document.createElement('div');
    dayNumber.className = 'calendar-day-number';
    dayNumber.textContent = cellDate.getDate();
    dayElement.appendChild(dayNumber);
    
    // Ajouter les tâches pour ce jour
    const dayTasks = getTasksForDate(cellDate);
    dayTasks.forEach(task => {
        const event = document.createElement('div');
        event.className = 'calendar-event';
        event.style.backgroundColor = task.color || '#6366f1';
        event.textContent = task.title;
        event.title = `${task.title} - ${task.category}`;
        event.onclick = () => editTask(task.id);
        dayElement.appendChild(event);
    });
    
    return dayElement;
}

function getTasksForDate(date) {
    const dateStr = date.toDateString();
    
    return tasks.filter(task => {
        if (!task.deadline) return false;
        
        const taskDate = new Date(task.deadline);
        return taskDate.toDateString() === dateStr;
    });
}

function getWeekStart(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = d.getDate() - day;
    return new Date(d.setDate(diff));
}

function updateZoomIndicator() {
    const indicator = document.getElementById('zoom-indicator');
    if (!indicator) return;
    
    const viewNames = {
        'month': '📅 Vue Mensuelle',
        'week': '📆 Vue Hebdomadaire',
        'day': '📋 Vue Journalière'
    };
    
    indicator.textContent = viewNames[calendarView];
}

// =============================================================================
// GESTION DES ÉVÉNEMENTS
// =============================================================================

function setupAuthEventListeners() {
    // Formulaire de connexion
    const loginForm = document.getElementById('loginForm');
    if (loginForm) {
        loginForm.onsubmit = async (e) => {
            e.preventDefault();
            const email = document.getElementById('loginEmail').value;
            const password = document.getElementById('loginPassword').value;
            
            try {
                await login(email, password);
            } catch (error) {
                // L'erreur est déjà gérée dans la fonction login
            }
        };
    }
    
    // Formulaire d'inscription
    const registerForm = document.getElementById('registerForm');
    if (registerForm) {
        registerForm.onsubmit = async (e) => {
            e.preventDefault();
            
            const firstName = document.getElementById('registerFirstName').value;
            const lastName = document.getElementById('registerLastName').value;
            const email = document.getElementById('registerEmail').value;
            const password = document.getElementById('registerPassword').value;
            const confirmPassword = document.getElementById('confirmPassword').value;
            
            if (password !== confirmPassword) {
                showToast('Les mots de passe ne correspondent pas', 'error');
                return;
            }
            
            try {
                await register({ firstName, lastName, email, password });
            } catch (error) {
                // L'erreur est déjà gérée dans la fonction register
            }
        };
    }
    
    // Validation de la force du mot de passe
    const passwordInput = document.getElementById('registerPassword');
    if (passwordInput) {
        passwordInput.oninput = (e) => {
            updatePasswordStrength(e.target.value);
        };
    }
}

function setupEventListeners() {
    // Navigation entre onglets
    document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.onclick = () => switchTab(tab.dataset.tab);
    });
    
    // Menu utilisateur
    const userAvatarBtn = document.getElementById('user-avatar-btn');
    const userDropdown = document.getElementById('user-dropdown');
    
    if (userAvatarBtn && userDropdown) {
        userAvatarBtn.onclick = (e) => {
            e.stopPropagation();
            userDropdown.classList.toggle('show');
        };
        
        document.onclick = () => {
            userDropdown.classList.remove('show');
        };
    }
    
    // Formulaire de création de tâche
    const taskForm = document.getElementById('task-form');
    if (taskForm) {
        taskForm.onsubmit = async (e) => {
            e.preventDefault();
            
            const title = document.getElementById('task-title').value;
            const description = document.getElementById('task-description').value;
            const category = document.getElementById('task-category').value;
            const priority = parseInt(document.getElementById('task-priority').value);
            const deadline = document.getElementById('task-deadline').value;
            
            if (!title || !category) {
                showToast('Veuillez remplir tous les champs requis', 'warning');
                return;
            }
            
            const taskData = {
                title,
                description: description || null,
                category,
                priority,
                deadline: deadline || null
            };
            
            await createTask(taskData);
        };
    }
    
    // Filtres
    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.onclick = () => {
            const filterType = btn.closest('.filter-group').querySelector('label').textContent.toLowerCase();
            const value = btn.dataset.category || btn.dataset.status || btn.dataset.priority;
            
            if (filterType.includes('catégorie')) {
                setFilter('category', value);
            } else if (filterType.includes('statut')) {
                setFilter('status', value);
            } else if (filterType.includes('priorité')) {
                setFilter('priority', value);
            }
        };
    });
    
    // Contrôles de vue
    document.querySelectorAll('.view-btn').forEach(btn => {
        btn.onclick = () => setView(btn.dataset.view);
    });
    
    // Navigation du calendrier
    const prevBtn = document.getElementById('prev-month');
    const nextBtn = document.getElementById('next-month');
    
    if (prevBtn) prevBtn.onclick = navigateCalendar;
    if (nextBtn) nextBtn.onclick = navigateCalendar;
    
    // Zoom du calendrier avec la molette
    const calendarGrid = document.getElementById('calendar-grid');
    if (calendarGrid) {
        calendarGrid.onwheel = handleCalendarWheel;
    }
    
    // Formulaire de création de catégorie
    const createCategoryForm = document.getElementById('create-category-form');
    if (createCategoryForm) {
        createCategoryForm.onsubmit = async (e) => {
            e.preventDefault();
            
            const name = document.getElementById('category-name').value;
            const icon = document.getElementById('category-icon').value;
            const color = document.getElementById('category-color').value;
            
            await createCategory({ name, icon, color });
        };
    }
    
    // Fermeture des modals
    document.querySelectorAll('.modal-close').forEach(btn => {
        btn.onclick = () => {
            const modal = btn.closest('.modal');
            closeModal(modal.id);
        };
    });
    
    const modalOverlay = document.getElementById('modal-overlay');
    if (modalOverlay) {
        modalOverlay.onclick = () => {
            document.querySelectorAll('.modal.show').forEach(modal => {
                closeModal(modal.id);
            });
        };
    }
}

// =============================================================================
// FONCTIONS UTILITAIRES
// =============================================================================

function switchTab(tabName) {
    // Masquer tous les contenus
    document.querySelectorAll('.tab-content').forEach(content => {
        content.classList.remove('active');
    });
    
    // Désactiver tous les onglets
    document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.classList.remove('active');
    });
    
    // Activer l'onglet et le contenu sélectionnés
    document.getElementById(`${tabName}-tab`).classList.add('active');
    document.querySelector(`[data-tab="${tabName}"]`).classList.add('active');
    
    // Actions spécifiques par onglet
    if (tabName === 'calendar') {
        updateCalendar();
    } else if (tabName === 'categories') {
        loadCategories();
    }
}

function setFilter(type, value) {
    currentFilters[type] = value;
    
    // Mettre à jour l'interface
    document.querySelectorAll(`.filter-btn[data-${type}]`).forEach(btn => {
        btn.classList.remove('active');
    });
    
    document.querySelector(`.filter-btn[data-${type}="${value}"]`).classList.add('active');
    
    // Recharger les tâches avec les nouveaux filtres
    updateTasksDisplay();
}

function clearFilters() {
    currentFilters = {
        category: 'all',
        status: 'all',
        priority: 'all'
    };
    
    document.querySelectorAll('.filter-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    
    document.querySelectorAll('.filter-btn[data-category="all"], .filter-btn[data-status="all"], .filter-btn[data-priority="all"]').forEach(btn => {
        btn.classList.add('active');
    });
    
    updateTasksDisplay();
}

function setView(view) {
    currentView = view;
    
    document.querySelectorAll('.view-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    
    document.querySelector(`.view-btn[data-view="${view}"]`).classList.add('active');
    
    updateTasksDisplay();
}

function navigateCalendar(direction) {
    const isNext = direction === 'next' || (typeof direction === 'object' && direction.target.id === 'next-month');
    
    if (calendarView === 'month') {
        currentCalendarDate.setMonth(currentCalendarDate.getMonth() + (isNext ? 1 : -1));
    } else if (calendarView === 'week') {
        currentCalendarDate.setDate(currentCalendarDate.getDate() + (isNext ? 7 : -7));
    } else if (calendarView === 'day') {
        currentCalendarDate.setDate(currentCalendarDate.getDate() + (isNext ? 1 : -1));
    }
    
    updateCalendar();
}

function handleCalendarWheel(e) {
    e.preventDefault();
    
    const zoomLevels = ['month', 'week', 'day'];
    let currentIndex = zoomLevels.indexOf(calendarView);
    
    if (e.deltaY < 0) {
        // Zoom avant
        if (currentIndex < zoomLevels.length - 1) {
            calendarView = zoomLevels[currentIndex + 1];
        }
    } else {
        // Zoom arrière
        if (currentIndex > 0) {
            calendarView = zoomLevels[currentIndex - 1];
        }
    }
    
    updateCalendar();
}

function clearTaskForm() {
    document.getElementById('task-title').value = '';
    document.getElementById('task-description').value = '';
    document.getElementById('task-category').value = '';
    document.getElementById('task-priority').value = '1';
    document.getElementById('task-deadline').value = '';
}

function showModal(modalId) {
    const modal = document.getElementById(modalId);
    const overlay = document.getElementById('modal-overlay');
    
    if (modal && overlay) {
        overlay.classList.add('show');
        modal.classList.add('show');
    }
}

function closeModal(modalId) {
    const modal = document.getElementById(modalId);
    const overlay = document.getElementById('modal-overlay');
    
    if (modal && overlay) {
        overlay.classList.remove('show');
        modal.classList.remove('show');
    }
}

function showCreateCategoryModal() {
    showModal('create-category-modal');
}

function selectIcon(icon) {
    document.getElementById('category-icon').value = icon;
}

function selectColor(color) {
    document.getElementById('category-color').value = color;
}

function showToast(message, type = 'info', duration = 5000) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const icons = {
        success: '✅',
        error: '❌',
        warning: '⚠️',
        info: 'ℹ️'
    };
    
    toast.innerHTML = `
        <div class="toast-icon">${icons[type] || icons.info}</div>
        <div class="toast-content">
            <div class="toast-message">${escapeHtml(message)}</div>
        </div>
        <button class="toast-close" onclick="this.parentElement.remove()">×</button>
    `;
    
    container.appendChild(toast);
    
    // Auto-suppression
    setTimeout(() => {
        if (toast.parentElement) {
            toast.remove();
        }
    }, duration);
}

function updatePasswordStrength(password) {
    const strengthBar = document.querySelector('.strength-fill');
    const strengthText = document.querySelector('.strength-text');
    
    if (!strengthBar || !strengthText) return;
    
    let strength = 0;
    let feedback = '';
    
    if (password.length >= 8) strength += 25;
    if (/[a-z]/.test(password)) strength += 25;
    if (/[A-Z]/.test(password)) strength += 25;
    if (/\d/.test(password)) strength += 25;
    if (/[@$!%*?&]/.test(password)) strength += 25;
    
    if (strength <= 25) {
        strengthBar.style.background = '#ef4444';
        feedback = 'Très faible';
    } else if (strength <= 50) {
        strengthBar.style.background = '#f59e0b';
        feedback = 'Faible';
    } else if (strength <= 75) {
        strengthBar.style.background = '#3b82f6';
        feedback = 'Correcte';
    } else {
        strengthBar.style.background = '#10b981';
        feedback = 'Forte';
    }
    
    strengthBar.style.width = `${Math.min(strength, 100)}%`;
    strengthText.textContent = `Sécurité du mot de passe: ${feedback}`;
}

function togglePassword(inputId) {
    const input = document.getElementById(inputId);
    const toggle = input.nextElementSibling;
    
    if (input.type === 'password') {
        input.type = 'text';
        toggle.textContent = '🙈';
    } else {
        input.type = 'password';
        toggle.textContent = '👁️';
    }
}

function formatDeadline(deadline) {
    const date = new Date(deadline);
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    today.setHours(0, 0, 0, 0);
    tomorrow.setHours(0, 0, 0, 0);
    date.setHours(0, 0, 0, 0);
    
    if (date.getTime() === today.getTime()) {
        return "Aujourd'hui";
    } else if (date.getTime() === tomorrow.getTime()) {
        return "Demain";
    } else if (date < today) {
        const diffDays = Math.floor((today - date) / (1000 * 60 * 60 * 24));
        return `Il y a ${diffDays} jour${diffDays > 1 ? 's' : ''}`;
    } else {
        return date.toLocaleDateString('fr-FR', { 
            day: 'numeric', 
            month: 'short',
            year: date.getFullYear() !== today.getFullYear() ? 'numeric' : undefined
        });
    }
}

function getDeadlineClass(deadline) {
    if (!deadline) return '';
    
    const date = new Date(deadline);
    const today = new Date();
    
    date.setHours(0, 0, 0, 0);
    today.setHours(0, 0, 0, 0);
    
    if (date < today) {
        return 'overdue';
    } else if (date.getTime() === today.getTime()) {
        return 'due-today';
    }
    
    return '';
}

function getPriorityIcon(priority) {
    const icons = {
        1: '🟢',
        2: '🔵', 
        3: '🟡',
        4: '🔴'
    };
    
    return icons[priority] || '⚪';
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function editTask(taskId) {
    // Implémentation de l'édition de tâche
    // Pour l'instant, afficher un toast
    showToast('Fonctionnalité d\'édition en cours de développement', 'info');
}

function editCategory(categoryId) {
    // Implémentation de l'édition de catégorie
    showToast('Fonctionnalité d\'édition en cours de développement', 'info');
}

function deleteCategory(categoryId) {
    // Implémentation de la suppression de catégorie
    showToast('Fonctionnalité de suppression en cours de développement', 'info');
}

function showProfile() {
    showToast('Profil utilisateur en cours de développement', 'info');
}

function showSettings() {
    showToast('Paramètres en cours de développement', 'info');
}

function showStats() {
    showToast('Statistiques en cours de développement', 'info');
}

// Vérifier le statut d'authentification au chargement de la page
window.addEventListener('load', () => {
    // Vérifier si on revient d'une authentification Google
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('auth') === 'success') {
        showToast('Connexion Google réussie !', 'success');
        // Nettoyer l'URL
        window.history.replaceState({}, document.title, window.location.pathname);
    }
});