// --- Importações do Firebase ---
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, signInWithCustomToken, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, doc, onSnapshot, setDoc, setLogLevel } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

// --- Variáveis de Configuração (Fornecidas pelo Ambiente) ---
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : {};
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;

// --- Estado Global da Aplicação ---
let db;
let auth;
let userId;
let globalPetData = {};
let globalClinicProfile = {};
let petDataDocRef;
let clinicProfileDocRef;
let currentReportData = []; // Armazena dados do relatório para exportação

// --- Dados Padrão (para novos usuários) ---
const defaultPetData = {
    biscoito: {
        info: { name: "Biscoito", species: "Cão", breed: "Golden Retriever", birthdate: "2022-03-15", owner: "Ana Silva", contact: "(11) 98765-4321", avatar: "🐶" },
        vaccines: [
            { id: "v1", name: "Polivalente (V8)", type: "essencial", dateGiven: "2024-05-20", dateDue: "2025-05-20" },
            { id: "v2", name: "Antirrábica", type: "essencial", dateGiven: "2024-05-20", dateDue: "2025-05-20" },
            { id: "v5", name: "Leptospirose", type: "essencial", dateGiven: "2024-11-10", dateDue: "2025-05-10" },
            { id: "v6", name: "Proxima V8 (Agendada)", type: "essencial", dateGiven: null, dateDue: "2025-05-20" },
            { id: "v_atrasada_1", name: "Vacina Atrasada (Exemplo)", type: "essencial", dateGiven: "2023-01-01", dateDue: "2024-01-01" }, // Atrasada
        ]
    },
    lola: {
        info: { name: "Lola", species: "Gato", breed: "Siamês", birthdate: "2023-01-10", owner: "Marcos Andrade", contact: "(21) 91234-5678", avatar: "🐱" },
        vaccines: [
            { id: "v7", name: "Polivalente (V4)", type: "essencial", dateGiven: "2024-02-15", dateDue: "2025-02-15" },
            { id: "v_atrasada_2", name: "Antirrábica (Exemplo)", type: "essencial", dateGiven: null, dateDue: "2024-05-01" }, // Agendada e Atrasada
        ]
    }
};
const defaultClinicProfile = {
    clinicName: "Clínica Veterinária PeloAmigo",
    logoUrl: "https://placehold.co/60x60/FFFFFF/319795?text=Vet"
};

// --- Seletores de Elementos DOM ---
const petSelectEl = document.getElementById('pet-select');
const petAvatarEl = document.getElementById('pet-avatar');
const petNameEl = document.getElementById('pet-name');
const petDetailsEl = document.getElementById('pet-details');
const ownerNameEl = document.getElementById('owner-name');
const ownerContactEl = document.getElementById('owner-contact');

const statusChartCtx = document.getElementById('status-chart').getContext('2d');
let statusChartInstance = null;

const upcomingListEl = document.getElementById('upcoming-list');
const upcomingNoneEl = document.getElementById('upcoming-none');
const tabs = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
const essenciaisTableBodyEl = document.getElementById('essenciais-table-body');
const opcionaisTableBodyEl = document.getElementById('opcionais-table-body');
const scheduleFormEl = document.getElementById('schedule-form');
const scheduleSubmitBtn = document.getElementById('schedule-submit-btn');
const loadingOverlayEl = document.getElementById('loading-overlay');
const mainContentEl = document.getElementById('main-content');
const activeTabClasses = 'border-teal-600 text-teal-700';
const inactiveTabClasses = 'border-transparent text-zinc-500 hover:text-zinc-700 hover:border-zinc-300';

// Modais
const settingsModal = document.getElementById('settings-modal');
const newPetModal = document.getElementById('new-pet-modal');
const overdueReportModal = document.getElementById('overdue-report-modal');

// --- Funções Auxiliares de UI (Modal) ---
function toggleModal(modalEl, show) {
    if (show) {
        modalEl.classList.remove('opacity-0', 'pointer-events-none');
        modalEl.querySelector('.modal-content').classList.remove('-translate-y-10');
    } else {
        modalEl.classList.add('opacity-0', 'pointer-events-none');
        modalEl.querySelector('.modal-content').classList.add('-translate-y-10');
    }
}

// --- Funções Auxiliares de Data/Lógica ---

function formatDate(dateString) {
    if (!dateString) return "N/A";
    const [year, month, day] = dateString.split('-');
    if (!day || !month || !year) return "N/A";
    return `${day}/${month}/${year}`;
}

function getTodayDate() {
    return new Date().toISOString().split('T')[0];
}

function getAge(birthdate) {
    const [year, month, day] = birthdate.split('-').map(Number);
    const birthDate = new Date(year, month - 1, day);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
    }
    return age;
}

function getVaccineStatus(vaccines) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const upcomingLimit = new Date();
    upcomingLimit.setDate(today.getDate() + 60);

    const status = {
        overdue_scheduled: [], // Agendadas e atrasadas (dateGiven == null, dateDue < today)
        pending_scheduled: [], // Agendadas para o futuro (dateGiven == null, dateDue >= today)
        applied_done: [], // Aplicadas e em dia (dateGiven != null, dateDue > today)
        applied_due: [], // Aplicadas, mas próxima dose vencendo (dateGiven != null, dateDue <= upcomingLimit)
        applied_overdue: [], // Aplicadas, mas próxima dose atrasada (dateGiven != null, dateDue < today)
        all_applied: [],
        all_scheduled: []
    };

    (vaccines || []).forEach(vaccine => {
        const dueDate = vaccine.dateDue ? new Date(vaccine.dateDue + 'T12:00:00') : null;

        if (vaccine.dateGiven === null || vaccine.dateGiven === undefined) {
            status.all_scheduled.push({ ...vaccine, status_type: 'scheduled' });
            if (!dueDate) return;
            if (dueDate < today) {
                status.overdue_scheduled.push(vaccine);
            } else {
                status.pending_scheduled.push(vaccine);
            }
        } else {
            let status_type = 'done';
            if (!dueDate) {
                status.applied_done.push(vaccine);
            } else if (dueDate < today) {
                status.applied_overdue.push(vaccine);
                status_type = 'overdue';
            } else if (dueDate <= upcomingLimit) {
                status.applied_due.push(vaccine);
                status_type = 'pending';
            } else {
                status.applied_done.push(vaccine);
            }
            status.all_applied.push({ ...vaccine, status_type });
        }
    });
    return status;
}

function getStatusBadge(status_type) {
    switch (status_type) {
        case 'overdue': return '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-800">Atrasada</span>';
        case 'pending': return '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800">A Vencer</span>';
        case 'done': return '<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-800">Em Dia</span>';
        default: return '';
    }
}

function updateStatusChart(status) {
    if (statusChartInstance) {
        statusChartInstance.destroy();
    }

    const overdue = status.applied_overdue.length;
    const pending = status.applied_due.length;
    const done = status.applied_done.length;
    const total = overdue + pending + done;

    const labels = ['Próx. Dose Atrasada', 'Próx. Dose A Vencer', 'Em Dia'];
    const data = [overdue, pending, done];
    const backgroundColors = ['#F87171', '#FBBF24', '#34D399'];

    if (total === 0) {
        labels.push('Sem Dados'); data.push(1); backgroundColors.push('#E5E7EB');
    }

    statusChartInstance = new Chart(statusChartCtx, {
        type: 'doughnut', data: { labels, datasets: [{ data, backgroundColor: backgroundColors, borderColor: '#ffffff', borderWidth: 3 }] },
        options: { responsive: true, maintainAspectRatio: false, cutout: '70%', plugins: { legend: { position: 'bottom', labels: { padding: 20, font: { size: 13 } } } } }
    });
}

// --- Funções Principais de Renderização e Lógica ---

function populatePetSelect() {
    const currentVal = petSelectEl.value;
    petSelectEl.innerHTML = '';
    const petIds = Object.keys(globalPetData).sort((a, b) => globalPetData[a].info.name.localeCompare(globalPetData[b].info.name));

    if (petIds.length === 0) {
        petSelectEl.innerHTML = '<option>Nenhum pet cadastrado.</option>';
        petSelectEl.disabled = true; return;
    }

    petIds.forEach(petId => {
        const pet = globalPetData[petId];
        const option = document.createElement('option');
        option.value = petId;
        option.textContent = `${pet.info.name} (${pet.info.species})`;
        petSelectEl.appendChild(option);
    });

    petSelectEl.disabled = false;
    if (petIds.includes(currentVal)) { petSelectEl.value = currentVal; }
}

function displayPetData() {
    const petId = petSelectEl.value;
    const data = globalPetData[petId];
    if (!data) { mainContentEl.classList.add('hidden'); return; }

    mainContentEl.classList.remove('hidden');

    const age = getAge(data.info.birthdate);
    petAvatarEl.textContent = data.info.avatar;
    petNameEl.textContent = data.info.name;
    petDetailsEl.textContent = `${data.info.species} • ${data.info.breed} • ${age} anos`;
    ownerNameEl.textContent = data.info.owner;
    ownerContactEl.textContent = data.info.contact;

    const status = getVaccineStatus(data.vaccines || []);

    upcomingListEl.innerHTML = '';
    const allScheduled = [...status.overdue_scheduled, ...status.pending_scheduled].sort((a, b) => new Date(a.dateDue) - new Date(b.dateDue));

    if (allScheduled.length > 0) {
        allScheduled.forEach(vaccine => {
            const li = document.createElement('li');
            const isOverdue = status.overdue_scheduled.includes(vaccine);
            const bgColor = isOverdue ? 'bg-red-50 border-red-200' : 'bg-yellow-50 border-yellow-200';
            const textColor = isOverdue ? 'text-red-800' : 'text-yellow-800';
            const dateColor = isOverdue ? 'text-red-700' : 'text-yellow-700';

            li.className = `flex flex-col sm:flex-row justify-between items-start sm:items-center p-3 rounded-lg border ${bgColor}`;
            li.innerHTML = `
                        <div>
                            <span class="font-medium ${textColor}">${vaccine.name}</span>
                            <span class="block sm:inline text-sm ${dateColor} font-semibold">
                                Agendada para: ${formatDate(vaccine.dateDue)} ${isOverdue ? '(Atrasada)' : ''}
                            </span>
                        </div>
                        <button class="check-in-btn mt-2 sm:mt-0 w-full sm:w-auto px-3 py-1.5 text-sm font-medium text-white bg-green-600 hover:bg-green-700 rounded-md shadow-sm" data-vaccine-id="${vaccine.id}">
                            Aplicar (Check-in)
                        </button>
                    `;
            upcomingListEl.appendChild(li);
        });
        upcomingNoneEl.classList.add('hidden');
    } else {
        upcomingNoneEl.classList.remove('hidden');
    }

    essenciaisTableBodyEl.innerHTML = '';
    opcionaisTableBodyEl.innerHTML = '';
    const appliedVaccines = status.all_applied.sort((a, b) => new Date(b.dateGiven) - new Date(a.dateGiven));

    appliedVaccines.forEach(vaccine => {
        const row = `
                    <tr class="hover:bg-zinc-50">
                        <td class="py-4 px-4 text-sm font-medium text-zinc-900">${vaccine.name}</td>
                        <td class="py-4 px-4 text-sm text-zinc-600">${formatDate(vaccine.dateGiven)}</td>
                        <td class="py-4 px-4 text-sm text-zinc-600">${formatDate(vaccine.dateDue)}</td>
                        <td class="py-4 px-4 text-sm text-zinc-600">${getStatusBadge(vaccine.status_type)}</td>
                    </tr>`;
        if (vaccine.type === 'essencial') { essenciaisTableBodyEl.innerHTML += row; }
        else { opcionaisTableBodyEl.innerHTML += row; }
    });

    if (essenciaisTableBodyEl.innerHTML === '') { essenciaisTableBodyEl.innerHTML = '<tr><td colspan="4" class="py-6 px-4 text-center text-zinc-500">Nenhum registro de vacina essencial aplicada.</td></tr>'; }
    if (opcionaisTableBodyEl.innerHTML === '') { opcionaisTableBodyEl.innerHTML = '<tr><td colspan="4" class="py-6 px-4 text-center text-zinc-500">Nenhum registro de vacina opcional aplicada.</td></tr>'; }

    updateStatusChart(status);
}

function setupTabs() {
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.className = `tab-btn whitespace-nowrap py-3 px-5 border-b-2 font-medium text-base ${inactiveTabClasses}`);
            tab.className = `tab-btn whitespace-nowrap py-3 px-5 border-b-2 font-medium text-base ${activeTabClasses}`;

            tabContents.forEach(content => content.classList.add('hidden'));
            const targetContent = document.getElementById(tab.id.replace('tab-', '') + '-content');
            if (targetContent) { targetContent.classList.remove('hidden'); }
        });
    });
    document.getElementById('tab-essenciais').click();
}

// --- Funções de Relatório ---
function generateOverdueReport() {
    currentReportData = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    Object.values(globalPetData).forEach(pet => {
        const status = getVaccineStatus(pet.vaccines || []);
        const allOverdue = [...status.overdue_scheduled, ...status.applied_overdue];

        if (allOverdue.length > 0) {
            allOverdue.forEach(vaccine => {
                currentReportData.push({
                    petName: pet.info.name,
                    ownerName: pet.info.owner,
                    ownerContact: pet.info.contact,
                    vaccineName: vaccine.name,
                    dateDue: vaccine.dateDue
                });
            });
        }
    });

    currentReportData.sort((a, b) => new Date(a.dateDue) - new Date(b.dateDue));
    return currentReportData;
}

function populateReportModal() {
    const data = generateOverdueReport();
    const tableBody = document.getElementById('overdue-report-table-body');
    const loadingEl = document.getElementById('overdue-report-loading');
    const emptyEl = document.getElementById('overdue-report-empty');
    const tableEl = overdueReportModal.querySelector('table');
    const exportBtn = document.getElementById('export-csv-btn');

    tableBody.innerHTML = '';

    if (data.length > 0) {
        data.forEach(item => {
            tableBody.innerHTML += `
                        <tr>
                            <td class="py-3 px-4 text-sm font-medium text-zinc-900">${item.petName}</td>
                            <td class="py-3 px-4 text-sm text-zinc-600">${item.ownerName}</td>
                            <td class="py-3 px-4 text-sm text-zinc-600">${item.ownerContact}</td>
                            <td class="py-3 px-4 text-sm text-red-700 font-medium">${item.vaccineName}</td>
                            <td class="py-3 px-4 text-sm text-red-700 font-medium">${formatDate(item.dateDue)}</td>
                        </tr>
                    `;
        });
        tableEl.classList.remove('hidden');
        emptyEl.classList.add('hidden');
        exportBtn.disabled = false;
    } else {
        tableEl.classList.add('hidden');
        emptyEl.classList.remove('hidden');
        exportBtn.disabled = true;
    }
    loadingEl.classList.add('hidden');
}

function exportOverdueToCSV() {
    if (currentReportData.length === 0) return;

    let csvContent = "data:text/csv;charset=utf-8,";
    csvContent += "Nome Paciente,Tutor,Contato,Vacina Atrasada,Data Vencimento\r\n";

    currentReportData.forEach(item => {
        const row = [item.petName, item.ownerName, `"${item.ownerContact}"`, item.vaccineName, formatDate(item.dateDue)].join(",");
        csvContent += row + "\r\n";
    });

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", "pacientes_vacinas_atrasadas.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

// --- Funções de Manipulação de Dados (Firestore) ---

async function saveDataToFirestore(data, docRef) {
    if (!docRef) return;
    try {
        await setDoc(docRef, data);
    } catch (error) {
        console.error("Erro ao salvar dados no Firestore: ", error);
    }
}

async function handleScheduleVaccine(e) {
    e.preventDefault();
    const petId = petSelectEl.value; if (!petId) return;
    const vaccineName = document.getElementById('vaccine-name').value;
    const vaccineDate = document.getElementById('vaccine-date').value;
    const vaccineType = document.getElementById('vaccine-type').value;
    if (!vaccineName || !vaccineDate) return;

    const newVaccine = { id: `v${Date.now()}`, name: vaccineName, type: vaccineType, dateGiven: null, dateDue: vaccineDate };
    if (!globalPetData[petId].vaccines) { globalPetData[petId].vaccines = []; }
    globalPetData[petId].vaccines.push(newVaccine);

    scheduleSubmitBtn.disabled = true;
    scheduleSubmitBtn.innerHTML = '<span class="spinner"></span> Agendando...';
    await saveDataToFirestore(globalPetData, petDataDocRef);
    scheduleFormEl.reset();
    scheduleSubmitBtn.disabled = false;
    scheduleSubmitBtn.innerHTML = 'Agendar';
}

async function handleCheckIn(e) {
    if (!e.target.classList.contains('check-in-btn')) return;
    const petId = petSelectEl.value;
    const vaccineId = e.target.dataset.vaccineId;
    if (!petId || !vaccineId) return;
    const vaccineIndex = globalPetData[petId].vaccines.findIndex(v => v.id === vaccineId);
    if (vaccineIndex === -1) return;

    const today = getTodayDate();
    const nextDueDate = new Date();
    nextDueDate.setFullYear(nextDueDate.getFullYear() + 1);
    const nextDueDateStr = nextDueDate.toISOString().split('T')[0];

    globalPetData[petId].vaccines[vaccineIndex].dateGiven = today;
    globalPetData[petId].vaccines[vaccineIndex].dateDue = nextDueDateStr;

    e.target.disabled = true;
    e.target.innerHTML = '<span class="spinner"></span>';
    await saveDataToFirestore(globalPetData, petDataDocRef);
}

async function handleSaveSettings(e) {
    e.preventDefault();
    const newName = document.getElementById('clinic-name-input').value;
    const newLogoUrl = document.getElementById('clinic-logo-url').value;

    globalClinicProfile = { clinicName: newName, logoUrl: newLogoUrl };

    const btn = document.getElementById('save-settings-btn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Salvando...';

    await saveDataToFirestore(globalClinicProfile, clinicProfileDocRef);

    btn.disabled = false;
    btn.innerHTML = 'Salvar Configurações';
    toggleModal(settingsModal, false);
}

async function handleSaveNewPet(e) {
    e.preventDefault();
    const petId = `pet_${Date.now()}`;
    const species = document.getElementById('new-pet-species').value;
    const newPet = {
        info: {
            name: document.getElementById('new-pet-name').value,
            species: species,
            breed: document.getElementById('new-pet-breed').value,
            birthdate: document.getElementById('new-pet-birthdate').value,
            owner: document.getElementById('new-pet-owner').value,
            contact: document.getElementById('new-pet-contact').value,
            avatar: species === 'Cão' ? '🐶' : '🐱'
        },
        vaccines: []
    };

    globalPetData[petId] = newPet;

    const btn = document.getElementById('save-new-pet-btn');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Salvando...';

    await saveDataToFirestore(globalPetData, petDataDocRef);

    btn.disabled = false;
    btn.innerHTML = 'Salvar Paciente';
    toggleModal(newPetModal, false);
    document.getElementById('new-pet-form').reset();

    // Seleciona o pet recém-criado
    // O snapshot vai atualizar o select, mas podemos setar o valor
    setTimeout(() => { petSelectEl.value = petId; displayPetData(); }, 500);
}

// --- Inicialização do Firebase ---

function initFirebase() {
    try {
        setLogLevel('debug');
        const app = initializeApp(firebaseConfig);
        db = getFirestore(app);
        auth = getAuth(app);

        onAuthStateChanged(auth, (user) => {
            if (user) {
                userId = user.uid;
                console.log("Usuário autenticado:", userId);

                const petDataPath = `artifacts/${appId}/users/${userId}/pet_data/clinic_pets`;
                petDataDocRef = doc(db, petDataPath);

                const profilePath = `artifacts/${appId}/users/${userId}/clinic_profile/settings`;
                clinicProfileDocRef = doc(db, profilePath);

                setupSnapshotListeners();
            } else {
                console.log("Usuário não autenticado, tentando login...");
                if (initialAuthToken) {
                    signInWithCustomToken(auth, initialAuthToken).catch(err => {
                        console.error("Falha no login com Custom Token:", err);
                        signInAnonymously(auth);
                    });
                } else {
                    signInAnonymously(auth);
                }
            }
        });
    } catch (error) {
        console.error("Erro ao inicializar o Firebase:", error);
        loadingOverlayEl.textContent = "Erro ao conectar ao banco de dados.";
    }
}

function setupSnapshotListeners() {
    if (!petDataDocRef || !clinicProfileDocRef) return;

    // Listener para dados dos Pets
    onSnapshot(petDataDocRef, (docSnap) => {
        loadingOverlayEl.classList.add('hidden');

        if (docSnap.exists()) {
            globalPetData = docSnap.data();
        } else {
            console.log("Nenhum dado de pet, criando documento padrão.");
            globalPetData = defaultPetData;
            saveDataToFirestore(globalPetData, petDataDocRef);
        }

        populatePetSelect();
        displayPetData();
        mainContentEl.classList.remove('hidden');

    }, (error) => {
        console.error("Erro no snapshot de pets: ", error);
        loadingOverlayEl.textContent = "Erro ao carregar dados dos pets.";
    });

    // Listener para perfil da Clínica
    onSnapshot(clinicProfileDocRef, (docSnap) => {
        if (docSnap.exists()) {
            globalClinicProfile = docSnap.data();
        } else {
            console.log("Nenhum perfil de clínica, criando padrão.");
            globalClinicProfile = defaultClinicProfile;
            saveDataToFirestore(globalClinicProfile, clinicProfileDocRef);
        }

        // Atualiza UI da Clínica
        document.getElementById('clinic-name').textContent = globalClinicProfile.clinicName || defaultClinicProfile.clinicName;
        document.getElementById('clinic-logo').src = globalClinicProfile.logoUrl || defaultClinicProfile.logoUrl;
        document.getElementById('clinic-name-input').value = globalClinicProfile.clinicName || '';
        document.getElementById('clinic-logo-url').value = globalClinicProfile.logoUrl || '';
    }, (error) => {
        console.error("Erro no snapshot do perfil: ", error);
    });
}

// --- Listeners de Eventos da UI ---

petSelectEl.addEventListener('change', displayPetData);
scheduleFormEl.addEventListener('submit', handleScheduleVaccine);
upcomingListEl.addEventListener('click', handleCheckIn);

// Listeners dos Modais
document.getElementById('open-settings-btn').addEventListener('click', () => toggleModal(settingsModal, true));
document.getElementById('close-settings-btn').addEventListener('click', () => toggleModal(settingsModal, false));
document.getElementById('settings-form').addEventListener('submit', handleSaveSettings);

document.getElementById('open-new-pet-btn').addEventListener('click', () => toggleModal(newPetModal, true));
document.getElementById('close-new-pet-btn').addEventListener('click', () => toggleModal(newPetModal, false));
document.getElementById('new-pet-form').addEventListener('submit', handleSaveNewPet);

document.getElementById('open-overdue-report-btn').addEventListener('click', () => {
    toggleModal(overdueReportModal, true);
    // Limpa dados antigos e mostra carregando
    document.getElementById('overdue-report-table-body').innerHTML = '';
    document.getElementById('overdue-report-loading').classList.remove('hidden');
    document.getElementById('overdue-report-empty').classList.add('hidden');
    document.getElementById('overdue-report-modal').querySelector('table').classList.add('hidden');
    // Gera o relatório
    populateReportModal();
});
document.getElementById('close-overdue-report-btn').addEventListener('click', () => toggleModal(overdueReportModal, false));
document.getElementById('export-csv-btn').addEventListener('click', exportOverdueToCSV);

// --- Ponto de Entrada ---
document.addEventListener('DOMContentLoaded', () => {
    setupTabs();
    initFirebase();
});