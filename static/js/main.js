/* ── Ona Video Maker – main.js ─────────────────────────────────────────── */

// ── Format icons mapping ────────────────────────────────────────────────────
const FORMAT_ICONS = {
  youtube_shorts:   'fa-brands fa-youtube',
  youtube_standard: 'fa-brands fa-youtube',
  instagram_reels:  'fa-brands fa-instagram',
  tiktok:           'fa-brands fa-tiktok',
  instagram_post:   'fa-brands fa-instagram',
  twitter:          'fa-brands fa-x-twitter',
};

// ── State ───────────────────────────────────────────────────────────────────
let selectedFiles = [];   // File objects chosen by the user
let uploadedFiles = [];   // Objects returned by /api/upload
let selectedFormat = 'youtube_shorts';
let currentJobId   = null;
let pollInterval   = null;

// ── DOM refs ─────────────────────────────────────────────────────────────────
const dropZone        = document.getElementById('dropZone');
const fileInput       = document.getElementById('fileInput');
const fileList        = document.getElementById('fileList');
const uploadBtn       = document.getElementById('uploadBtn');

const stepUpload      = document.getElementById('step-upload');
const stepSettings    = document.getElementById('step-settings');
const stepProcessing  = document.getElementById('step-processing');
const stepResult      = document.getElementById('step-result');

const formatGrid      = document.getElementById('formatGrid');
const processBtn      = document.getElementById('processBtn');
const backBtn         = document.getElementById('backBtn');

const progressBar     = document.getElementById('progressBar');
const progressLabel   = document.getElementById('progressLabel');
const aiTitleBadge    = document.getElementById('aiTitleBadge');
const aiTitleText     = document.getElementById('aiTitleText');

const previewVideo    = document.getElementById('previewVideo');
const downloadBtn     = document.getElementById('downloadBtn');
const newMontageBtn   = document.getElementById('newMontageBtn');
const resultAiBadge   = document.getElementById('resultAiBadge');
const resultAiTitle   = document.getElementById('resultAiTitle');
const formatChip      = document.getElementById('formatChip');

const errorBanner     = document.getElementById('errorBanner');
const errorMsg        = document.getElementById('errorMsg');
const closeError      = document.getElementById('closeError');

// ── Utility ──────────────────────────────────────────────────────────────────
function showError(msg) {
  errorMsg.textContent = msg;
  errorBanner.classList.remove('hidden');
}
closeError.addEventListener('click', () => errorBanner.classList.add('hidden'));

function fmtSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function show(el)  { el.classList.remove('hidden'); }
function hide(el)  { el.classList.add('hidden'); }

// ── Load formats from API ─────────────────────────────────────────────────────
async function loadFormats() {
  try {
    const res  = await fetch('/api/formats');
    const data = await res.json();
    renderFormats(data);
  } catch (e) {
    showError('Impossible de charger les formats disponibles.');
  }
}

function renderFormats(formats) {
  formatGrid.innerHTML = '';
  Object.entries(formats).forEach(([key, info]) => {
    const card = document.createElement('div');
    card.className = 'format-card' + (key === selectedFormat ? ' selected' : '');
    card.dataset.key = key;
    const icon = FORMAT_ICONS[key] || 'fa-solid fa-film';
    card.innerHTML = `
      <div class="fc-icon"><i class="${icon}"></i></div>
      <div class="fc-label">${info.label}</div>
      <div class="fc-aspect">${info.aspect}${info.max_duration ? ` · max ${info.max_duration}s` : ''}</div>
    `;
    card.addEventListener('click', () => selectFormat(key, card));
    formatGrid.appendChild(card);
  });
}

function selectFormat(key, card) {
  selectedFormat = key;
  document.querySelectorAll('.format-card').forEach(c => c.classList.remove('selected'));
  card.classList.add('selected');
}

// ── Drag & drop ───────────────────────────────────────────────────────────────
dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  addFiles([...e.dataTransfer.files]);
});
dropZone.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => addFiles([...fileInput.files]));

function addFiles(newFiles) {
  newFiles.forEach(f => {
    if (!f.type.startsWith('video/')) { showError(`Le fichier "${f.name}" n'est pas une vidéo.`); return; }
    if (selectedFiles.find(x => x.name === f.name && x.size === f.size)) return;
    selectedFiles.push(f);
    renderFileItem(f);
  });
  uploadBtn.disabled = selectedFiles.length === 0;
  fileInput.value = '';
}

function renderFileItem(file) {
  const li = document.createElement('li');
  li.className = 'file-item';
  li.dataset.name = file.name;
  li.innerHTML = `
    <i class="fa-solid fa-file-video fi-icon"></i>
    <span class="fi-name">${file.name}</span>
    <span class="fi-size">${fmtSize(file.size)}</span>
    <button class="fi-remove" title="Supprimer"><i class="fa-solid fa-xmark"></i></button>
  `;
  li.querySelector('.fi-remove').addEventListener('click', () => removeFile(file, li));
  fileList.appendChild(li);
}

function removeFile(file, li) {
  selectedFiles = selectedFiles.filter(f => f !== file);
  li.remove();
  uploadBtn.disabled = selectedFiles.length === 0;
}

// ── Upload ────────────────────────────────────────────────────────────────────
uploadBtn.addEventListener('click', async () => {
  if (selectedFiles.length === 0) return;
  uploadBtn.disabled = true;
  uploadBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Envoi en cours…';

  // Mark items as uploading
  document.querySelectorAll('.file-item').forEach(li => li.classList.add('uploading'));

  const formData = new FormData();
  selectedFiles.forEach(f => formData.append('files', f));

  try {
    const res = await fetch('/api/upload', { method: 'POST', body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erreur upload');

    uploadedFiles = data.files;
    document.querySelectorAll('.file-item').forEach(li => {
      li.classList.remove('uploading');
      li.classList.add('done');
      li.querySelector('.fi-icon').className = 'fa-solid fa-circle-check fi-icon';
      li.querySelector('.fi-remove').remove();
    });

    // Go to settings
    await loadFormats();
    hide(stepUpload);
    show(stepSettings);
  } catch (err) {
    showError(err.message);
    uploadBtn.disabled = false;
    uploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i> Envoyer les vidéos';
    document.querySelectorAll('.file-item').forEach(li => li.classList.remove('uploading'));
  }
});

// ── Transition radio pills ────────────────────────────────────────────────────
document.querySelectorAll('.radio-pill').forEach(pill => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('.radio-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    pill.querySelector('input').checked = true;
  });
});

// ── Back ──────────────────────────────────────────────────────────────────────
backBtn.addEventListener('click', () => {
  hide(stepSettings);
  show(stepUpload);
  uploadBtn.disabled = false;
  uploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i> Envoyer les vidéos';
  document.querySelectorAll('.file-item').forEach(li => {
    li.classList.remove('done', 'uploading');
    li.querySelector('.fi-icon').className = 'fa-solid fa-file-video fi-icon';
  });
  uploadedFiles = [];
});

// ── Process ───────────────────────────────────────────────────────────────────
processBtn.addEventListener('click', async () => {
  const transition = document.querySelector('.radio-pill.active').dataset.value;
  const useAiTitle = document.getElementById('aiTitleToggle').checked;

  processBtn.disabled = true;
  processBtn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Démarrage…';

  try {
    const res = await fetch('/api/process', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_ids:     uploadedFiles.map(f => f.id),
        preset:       selectedFormat,
        transition:   transition,
        use_ai_title: useAiTitle,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erreur lors du lancement');

    currentJobId = data.job_id;

    // Show AI title if returned
    if (data.ai_title) {
      aiTitleText.textContent = `✨ Titre suggéré : "${data.ai_title}"`;
      show(aiTitleBadge);
    } else {
      hide(aiTitleBadge);
    }

    hide(stepSettings);
    show(stepProcessing);
    startPolling();
  } catch (err) {
    showError(err.message);
    processBtn.disabled = false;
    processBtn.innerHTML = '<i class="fa-solid fa-gear"></i> Lancer le montage';
  }
});

// ── Polling ───────────────────────────────────────────────────────────────────
const STATUS_LABELS = {
  queued:     'En attente…',
  processing: 'Traitement en cours…',
  done:       'Terminé !',
  error:      'Erreur',
};

function startPolling() {
  let fakeProgress = 5;
  progressBar.style.width = fakeProgress + '%';
  progressLabel.textContent = STATUS_LABELS['queued'];

  pollInterval = setInterval(async () => {
    try {
      const res  = await fetch(`/api/job/${currentJobId}`);
      const data = await res.json();

      if (data.status === 'processing') {
        fakeProgress = Math.min(fakeProgress + 8, 85);
        progressBar.style.width = fakeProgress + '%';
        progressLabel.textContent = STATUS_LABELS['processing'];
      } else if (data.status === 'done') {
        clearInterval(pollInterval);
        progressBar.style.width = '100%';
        progressLabel.textContent = STATUS_LABELS['done'];
        setTimeout(() => showResult(data), 600);
      } else if (data.status === 'error') {
        clearInterval(pollInterval);
        showError(data.error || 'Une erreur est survenue.');
        hide(stepProcessing);
        show(stepSettings);
        processBtn.disabled = false;
        processBtn.innerHTML = '<i class="fa-solid fa-gear"></i> Lancer le montage';
      }
    } catch (err) {
      // network hiccup, keep polling
    }
  }, 1500);
}

// ── Show result ───────────────────────────────────────────────────────────────
async function showResult(jobData) {
  hide(stepProcessing);
  show(stepResult);

  // Preview
  previewVideo.src = `/api/preview/${currentJobId}`;

  // Download link
  downloadBtn.href = `/api/download/${currentJobId}`;

  // AI title
  const title = jobData.ai_title || (aiTitleText.textContent.replace('✨ Titre suggéré : "', '').replace('"', ''));
  if (title && title !== aiTitleText.textContent) {
    resultAiTitle.textContent = `✨ ${title}`;
    resultAiBadge.style.display = 'flex';
  } else if (aiTitleBadge && !aiTitleBadge.classList.contains('hidden')) {
    resultAiTitle.textContent = aiTitleText.textContent;
    resultAiBadge.style.display = 'flex';
  }

  // Format chip
  try {
    const res     = await fetch('/api/formats');
    const formats = await res.json();
    const preset  = formats[selectedFormat];
    if (preset) {
      formatChip.innerHTML =
        `Format : <strong>${preset.label}</strong> · ${preset.aspect}` +
        (preset.max_duration ? ` · max ${preset.max_duration}s` : '');
    }
  } catch (_) {}
}

// ── New montage ───────────────────────────────────────────────────────────────
newMontageBtn.addEventListener('click', () => {
  // Reset state
  selectedFiles  = [];
  uploadedFiles  = [];
  currentJobId   = null;
  selectedFormat = 'youtube_shorts';

  fileList.innerHTML = '';
  uploadBtn.disabled = true;
  uploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i> Envoyer les vidéos';
  progressBar.style.width = '0%';
  previewVideo.src = '';
  resultAiBadge.style.display = 'none';
  processBtn.disabled = false;
  processBtn.innerHTML = '<i class="fa-solid fa-gear"></i> Lancer le montage';
  hide(aiTitleBadge);
  hide(stepResult);
  hide(stepSettings);
  hide(stepProcessing);
  show(stepUpload);
});
