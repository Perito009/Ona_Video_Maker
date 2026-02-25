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
let formatPresets  = {};
let trimRanges     = {};
const clipObjectUrls = new Map();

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

const clipList        = document.getElementById('clipList');
const clipTotalLabel  = document.getElementById('clipTotalLabel');
const clipLimitLabel  = document.getElementById('clipLimitLabel');
const clipLimitHint   = document.getElementById('clipLimitHint');
const clipLimitGroup  = document.getElementById('clipLimitGroup');
const suggestTrimBtn  = document.getElementById('suggestTrimBtn');
const resetTrimBtn    = document.getElementById('resetTrimBtn');

// ── Utility ──────────────────────────────────────────────────────────────────
function showError(msg) {
  errorMsg.textContent = msg;
  errorBanner.classList.remove('hidden');
}
on(closeError, 'click', () => errorBanner.classList.add('hidden'));

function fmtSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function show(el)  { el.classList.remove('hidden'); }
function hide(el)  { el.classList.add('hidden'); }
function on(el, event, handler) {
  if (el) el.addEventListener(event, handler);
}

// ── Load formats from API ─────────────────────────────────────────────────────
async function loadFormats() {
  try {
    const res  = await fetch('/api/formats');
    const data = await res.json();
    formatPresets = data;
    renderFormats(data);
    updateClipSummary();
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
  updateClipSummary();
}

function getPreset() {
  return formatPresets[selectedFormat] || null;
}

function getEffectiveDuration(file) {
  const original = Number(file.duration || 0);
  const range = trimRanges[file.id];
  if (!range) return original;
  const start = Number(range.start || 0);
  const end = Number(range.end || original);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return original;
  return Math.min(original, end - start);
}

function updateClipSummary() {
  if (!clipLimitGroup) return;
  const preset = getPreset();
  const total = uploadedFiles.reduce((sum, f) => sum + getEffectiveDuration(f), 0);
  if (processBtn) processBtn.disabled = uploadedFiles.length === 0;
  if (clipTotalLabel) {
    clipTotalLabel.textContent = `Total: ${total.toFixed(1)}s`;
  }
  if (preset && preset.max_duration) {
    clipLimitLabel.textContent = `Limite: ${preset.max_duration}s`;
    clipLimitHint.textContent = 'Ajuste chaque clip si tu veux respecter la limite.';
    const over = total > preset.max_duration;
    if (clipTotalLabel) {
      clipTotalLabel.parentElement.classList.toggle('over-limit', over);
    }
    if (suggestTrimBtn) suggestTrimBtn.disabled = uploadedFiles.length === 0;
  } else {
    clipLimitLabel.textContent = 'Sans limite de duree';
    clipLimitHint.textContent = 'Ce format n\'a pas de limite de duree.';
    if (clipTotalLabel) {
      clipTotalLabel.parentElement.classList.remove('over-limit');
    }
    if (suggestTrimBtn) suggestTrimBtn.disabled = true;
  }
}

function renderClipList() {
  if (!clipList) return;
  clipList.innerHTML = '';
  trimRanges = {};
  clipObjectUrls.forEach(url => URL.revokeObjectURL(url));
  clipObjectUrls.clear();
  const fileMap = new Map(selectedFiles.map(f => [`${f.name}|${f.size}`, f]));
  uploadedFiles.forEach(file => {
    const row = document.createElement('div');
    row.className = 'clip-item';
    row.dataset.id = file.id;
    const dur = Number(file.duration || 0);
    const safeDur = Number.isFinite(dur) ? dur : 0;
    const local = fileMap.get(`${file.filename}|${file.size}`);
    const previewUrl = local ? URL.createObjectURL(local) : null;
    if (previewUrl) clipObjectUrls.set(file.id, previewUrl);
    row.innerHTML = `
      <div class="clip-head">
        <div class="clip-name" title="${file.filename}">${file.filename}</div>
        <div class="clip-meta">Duree: ${safeDur.toFixed(1)}s</div>
        <button class="clip-remove" type="button" title="Retirer ce clip">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
      <div class="clip-preview">
        ${previewUrl ? `<video class="clip-video" src="${previewUrl}" muted playsinline controls></video>` : ''}
      </div>
      <div class="clip-timeline">
        <div class="timeline-track" data-duration="${safeDur.toFixed(2)}">
          <div class="timeline-selected"></div>
          <input class="clip-range clip-start" type="range" min="0" max="${safeDur.toFixed(2)}" step="0.1" value="0" />
          <input class="clip-range clip-end" type="range" min="0" max="${safeDur.toFixed(2)}" step="0.1" value="${safeDur.toFixed(2)}" />
        </div>
        <div class="clip-time-inputs">
          <label>Debut
            <input class="clip-input" type="number" min="0" step="0.1" value="0" />
          </label>
          <label>Fin
            <input class="clip-input" type="number" min="0.1" step="0.1" value="${safeDur.toFixed(1)}" />
          </label>
        </div>
      </div>
    `;
    const startRange = row.querySelector('.clip-start');
    const endRange = row.querySelector('.clip-end');
    const timeInputs = row.querySelectorAll('.clip-time-inputs .clip-input');
    const startInput = timeInputs[0] || null;
    const endInput = timeInputs[1] || null;
    const selected = row.querySelector('.timeline-selected');
    const video = row.querySelector('.clip-video');
    const removeBtn = row.querySelector('.clip-remove');

    const syncSelected = (start, end) => {
      if (!selected) return;
      const max = safeDur || 1;
      const left = Math.max(0, (start / max) * 100);
      const right = Math.max(0, 100 - (end / max) * 100);
      selected.style.left = `${left}%`;
      selected.style.right = `${right}%`;
    };

    const applyRange = (start, end) => {
      if (!startRange || !endRange || !startInput || !endInput) return;
      if (end <= start + 0.05) end = Math.min(safeDur, start + 0.1);
      start = Math.max(0, Math.min(start, safeDur));
      end = Math.max(0, Math.min(end, safeDur));
      startRange.value = start.toFixed(1);
      endRange.value = end.toFixed(1);
      startInput.value = start.toFixed(1);
      endInput.value = end.toFixed(1);
      syncSelected(start, end);
      if (start <= 0.05 && end >= safeDur - 0.05) {
        delete trimRanges[file.id];
      } else {
        trimRanges[file.id] = { start, end };
      }
      updateClipSummary();
    };

    const updateFromRange = () => {
      if (!startRange || !endRange) return;
      let start = parseFloat(startRange.value);
      let end = parseFloat(endRange.value);
      if (start > end) [start, end] = [end, start];
      applyRange(start, end);
      if (video) video.currentTime = start;
    };

    const updateFromInput = () => {
      if (!startInput || !endInput) return;
      const start = parseFloat(startInput.value);
      const end = parseFloat(endInput.value);
      if (!Number.isFinite(start) || !Number.isFinite(end)) return;
      applyRange(start, end);
      if (video) video.currentTime = start;
    };

    on(startRange, 'input', updateFromRange);
    on(endRange, 'input', updateFromRange);
    on(startInput, 'input', updateFromInput);
    on(endInput, 'input', updateFromInput);
    on(startInput, 'change', updateFromInput);
    on(endInput, 'change', updateFromInput);
    on(video, 'loadedmetadata', () => {
      video.currentTime = 0;
    });

    on(removeBtn, 'click', () => {
      uploadedFiles = uploadedFiles.filter(item => item.id !== file.id);
      delete trimRanges[file.id];
      const url = clipObjectUrls.get(file.id);
      if (url) {
        URL.revokeObjectURL(url);
        clipObjectUrls.delete(file.id);
      }
      row.remove();
      updateClipSummary();
    });

    applyRange(0, safeDur);
    clipList.appendChild(row);
  });
  updateClipSummary();
}

if (suggestTrimBtn) suggestTrimBtn.addEventListener('click', () => {
  const preset = getPreset();
  if (!preset || !preset.max_duration) return;
  const total = uploadedFiles.reduce((sum, f) => sum + getEffectiveDuration(f), 0);
  if (total <= preset.max_duration) {
    showError(`La duree totale (${total.toFixed(1)}s) est deja dans la limite (${preset.max_duration}s).`);
    return;
  }
  const ratio = preset.max_duration / total;
  uploadedFiles.forEach(file => {
    const dur = Number(file.duration || 0);
    if (!Number.isFinite(dur) || dur <= 0) return;
    const suggested = Math.max(1, Math.round(dur * ratio * 10) / 10);
    trimRanges[file.id] = { start: 0, end: suggested };
    const row = clipList.querySelector(`.clip-item[data-id="${file.id}"]`);
    if (row) {
      const startRange = row.querySelector('.clip-start');
      const endRange = row.querySelector('.clip-end');
      const timeInputs = row.querySelectorAll('.clip-time-inputs .clip-input');
      const startInput = timeInputs[0] || null;
      const endInput = timeInputs[1] || null;
      if (startRange && endRange && startInput && endInput) {
        startRange.value = '0';
        endRange.value = suggested.toFixed(1);
        startInput.value = '0';
        endInput.value = suggested.toFixed(1);
        endRange.dispatchEvent(new Event('input'));
      }
    }
  });
  updateClipSummary();
});

if (resetTrimBtn) resetTrimBtn.addEventListener('click', () => {
  trimRanges = {};
  uploadedFiles.forEach(file => {
    const dur = Number(file.duration || 0);
    const row = clipList.querySelector(`.clip-item[data-id="${file.id}"]`);
    if (!row) return;
    const startRange = row.querySelector('.clip-start');
    const endRange = row.querySelector('.clip-end');
    const timeInputs = row.querySelectorAll('.clip-time-inputs .clip-input');
    const startInput = timeInputs[0] || null;
    const endInput = timeInputs[1] || null;
    if (startRange) startRange.value = '0';
    if (endRange && Number.isFinite(dur)) endRange.value = dur.toFixed(1);
    if (startInput) startInput.value = '0';
    if (endInput && Number.isFinite(dur)) endInput.value = dur.toFixed(1);
    if (endRange) endRange.dispatchEvent(new Event('input'));
  });
  updateClipSummary();
});

// ── Drag & drop ───────────────────────────────────────────────────────────────
on(dropZone, 'dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
on(dropZone, 'dragleave', () => dropZone.classList.remove('drag-over'));
on(dropZone, 'drop', e => {
  e.preventDefault();
  dropZone.classList.remove('drag-over');
  addFiles([...e.dataTransfer.files]);
});
on(dropZone, 'click', () => fileInput.click());
on(fileInput, 'change', () => addFiles([...fileInput.files]));

function addFiles(newFiles) {
  newFiles.forEach(f => {
    if (!f.type.startsWith('video/')) { showError(`Le fichier "${f.name}" n'est pas une vidéo.`); return; }
    if (selectedFiles.find(x => x.name === f.name && x.size === f.size)) return;
    selectedFiles.push(f);
    renderFileItem(f);
  });
  uploadBtn.disabled = selectedFiles.length === 0;
  if (fileInput) fileInput.value = '';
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
  on(li.querySelector('.fi-remove'), 'click', () => removeFile(file, li));
  fileList.appendChild(li);
}

function removeFile(file, li) {
  selectedFiles = selectedFiles.filter(f => f !== file);
  li.remove();
  uploadBtn.disabled = selectedFiles.length === 0;
}

// ── Upload ────────────────────────────────────────────────────────────────────
on(uploadBtn, 'click', async () => {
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
    renderClipList();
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
on(backBtn, 'click', () => {
  hide(stepSettings);
  show(stepUpload);
  uploadBtn.disabled = false;
  uploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i> Envoyer les vidéos';
  document.querySelectorAll('.file-item').forEach(li => {
    li.classList.remove('done', 'uploading');
    li.querySelector('.fi-icon').className = 'fa-solid fa-file-video fi-icon';
  });
  uploadedFiles = [];
  trimRanges = {};
  clipObjectUrls.forEach(url => URL.revokeObjectURL(url));
  clipObjectUrls.clear();
  if (clipList) clipList.innerHTML = '';
});

// ── Process ───────────────────────────────────────────────────────────────────
on(processBtn, 'click', async () => {
  const transition = document.querySelector('.radio-pill.active').dataset.value;
  const useAiTitle = document.getElementById('aiTitleToggle').checked;
  const preset = getPreset();
  const total = uploadedFiles.reduce((sum, f) => sum + getEffectiveDuration(f), 0);

  if (preset && preset.max_duration && total > preset.max_duration) {
    showError(`La duree totale (${total.toFixed(1)}s) depasse la limite du format (${preset.max_duration}s). Ajuste les clips.`);
    return;
  }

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
        trim_ranges: trimRanges,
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
on(newMontageBtn, 'click', () => {
  // Reset state
  selectedFiles  = [];
  uploadedFiles  = [];
  currentJobId   = null;
  selectedFormat = 'youtube_shorts';
  trimRanges     = {};

  fileList.innerHTML = '';
  uploadBtn.disabled = true;
  uploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i> Envoyer les vidéos';
  progressBar.style.width = '0%';
  previewVideo.src = '';
  clipObjectUrls.forEach(url => URL.revokeObjectURL(url));
  clipObjectUrls.clear();
  if (clipList) clipList.innerHTML = '';
  resultAiBadge.style.display = 'none';
  processBtn.disabled = false;
  processBtn.innerHTML = '<i class="fa-solid fa-gear"></i> Lancer le montage';
  hide(aiTitleBadge);
  hide(stepResult);
  hide(stepSettings);
  hide(stepProcessing);
  show(stepUpload);
});
