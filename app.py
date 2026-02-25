import os
import uuid
import json
import subprocess
import threading
from pathlib import Path
from flask import Flask, request, jsonify, send_file, render_template
from flask_cors import CORS
from werkzeug.utils import secure_filename
from dotenv import load_dotenv

load_dotenv()

app = Flask(__name__)
CORS(app)

# Configuration
app.config['MAX_CONTENT_LENGTH'] = 500 * 1024 * 1024  # 500 MB max upload
UPLOAD_FOLDER = Path('uploads')
OUTPUT_FOLDER = Path('outputs')
ALLOWED_EXTENSIONS = {'mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v', 'wmv'}

UPLOAD_FOLDER.mkdir(exist_ok=True)
OUTPUT_FOLDER.mkdir(exist_ok=True)

# In-memory job store
jobs = {}
_VIDEO_ENCODER = None
uploaded_meta = {}

# Export format presets
FORMAT_PRESETS = {
    'youtube_shorts': {
        'label': 'YouTube Shorts',
        'width': 1080,
        'height': 1920,
        'max_duration': 60,
        'fps': 30,
        'aspect': '9:16',
    },
    'youtube_standard': {
        'label': 'YouTube Standard (16:9)',
        'width': 1920,
        'height': 1080,
        'max_duration': None,
        'fps': 30,
        'aspect': '16:9',
    },
    'instagram_reels': {
        'label': 'Instagram Reels',
        'width': 1080,
        'height': 1920,
        'max_duration': 90,
        'fps': 30,
        'aspect': '9:16',
    },
    'tiktok': {
        'label': 'TikTok',
        'width': 1080,
        'height': 1920,
        'max_duration': 60,
        'fps': 30,
        'aspect': '9:16',
    },
    'instagram_post': {
        'label': 'Instagram Post (1:1)',
        'width': 1080,
        'height': 1080,
        'max_duration': 60,
        'fps': 30,
        'aspect': '1:1',
    },
    'twitter': {
        'label': 'Twitter / X',
        'width': 1280,
        'height': 720,
        'max_duration': 140,
        'fps': 30,
        'aspect': '16:9',
    },
}


def allowed_file(filename):
    return '.' in filename and filename.rsplit('.', 1)[1].lower() in ALLOWED_EXTENSIONS


def get_video_duration(path):
    """Return duration in seconds using ffprobe."""
    try:
        result = subprocess.run(
            ['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
             '-of', 'default=noprint_wrappers=1:nokey=1', str(path)],
            capture_output=True, text=True, timeout=30
        )
        return float(result.stdout.strip())
    except Exception:
        return 0.0


def get_video_info(path):
    """Return basic video info dict."""
    try:
        result = subprocess.run(
            ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
             '-show_entries', 'stream=width,height,r_frame_rate',
             '-show_entries', 'format=duration,size',
             '-of', 'json', str(path)],
            capture_output=True, text=True, timeout=30
        )
        data = json.loads(result.stdout)
        stream = data.get('streams', [{}])[0]
        fmt = data.get('format', {})
        fps_parts = stream.get('r_frame_rate', '30/1').split('/')
        fps = round(int(fps_parts[0]) / int(fps_parts[1]), 2) if len(fps_parts) == 2 else 30
        return {
            'width': stream.get('width', 0),
            'height': stream.get('height', 0),
            'fps': fps,
            'duration': round(float(fmt.get('duration', 0)), 2),
            'size': int(fmt.get('size', 0)),
        }
    except Exception:
        return {}


def _run_subprocess(cmd, timeout, action):
    """Run a subprocess command and raise with stderr on failure."""
    result = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    if result.returncode != 0:
        stderr = (result.stderr or '').strip()
        stdout = (result.stdout or '').strip()
        detail = stderr if stderr else stdout if stdout else 'Unknown error'
        raise RuntimeError(f"{action} failed: {detail}")
    return result


def _select_video_encoder():
    global _VIDEO_ENCODER
    if _VIDEO_ENCODER:
        return _VIDEO_ENCODER
    try:
        result = subprocess.run(
            ['ffmpeg', '-hide_banner', '-encoders'],
            capture_output=True, text=True, timeout=10
        )
        encoders = (result.stdout or '').lower()
        if 'libx264' in encoders:
            _VIDEO_ENCODER = 'libx264'
        elif 'libopenh264' in encoders:
            _VIDEO_ENCODER = 'libopenh264'
        elif ' h264 ' in encoders or '\th264 ' in encoders:
            _VIDEO_ENCODER = 'h264'
        else:
            _VIDEO_ENCODER = 'mpeg4'
    except Exception:
        _VIDEO_ENCODER = 'mpeg4'
    return _VIDEO_ENCODER


def _video_encode_args():
    encoder = _select_video_encoder()
    if encoder == 'libx264':
        return ['-c:v', 'libx264', '-preset', 'fast', '-crf', '23']
    if encoder == 'libopenh264':
        return ['-c:v', 'libopenh264', '-b:v', '2M']
    if encoder == 'h264':
        return ['-c:v', 'h264', '-b:v', '2M']
    return ['-c:v', 'mpeg4', '-q:v', '3']


def _audio_encode_args():
    return ['-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2']


def build_ffmpeg_montage(
    input_files,
    output_path,
    preset,
    transition,
    ai_title,
    trim_overrides=None,
    trim_ranges=None,
):
    """Build the ffmpeg command for video montage and run it."""
    trim_overrides = trim_overrides or {}
    trim_ranges = trim_ranges or {}
    p = FORMAT_PRESETS[preset]
    w, h = p['width'], p['height']
    fps = p['fps']
    max_dur = p['max_duration']

    if max_dur and len(input_files) > 1:
        durations = []
        for item in input_files:
            src = item['path']
            fid = item['id']
            dur = get_video_duration(src)
            range_cfg = trim_ranges.get(fid) or {}
            if range_cfg:
                start = max(0.0, float(range_cfg.get('start', 0)))
                end = float(range_cfg.get('end', dur))
                end = min(end, dur)
                effective = max(0.0, end - start)
            else:
                requested = trim_overrides.get(fid)
                effective = min(dur, requested) if requested else dur
            durations.append((fid, src, dur, effective))
        total = sum(d[3] for d in durations)
        if total > max_dur:
            items = []
            for fid, src, dur, _ in durations:
                name = uploaded_meta.get(fid, {}).get('filename') or src.name
                items.append(f"{name} ({dur:.1f}s)")
            raise ValueError(
                "La duree totale depasse la limite du format. "
                f"Total: {total:.1f}s, limite: {max_dur}s. "
                "Choisis les videos a reduire: " + ", ".join(items)
            )

    # Step 1: Normalise each clip (scale + crop to target resolution + limit duration)
    temp_clips = []
    for idx, item in enumerate(input_files):
        src = item['path']
        fid = item['id']
        tmp = OUTPUT_FOLDER / f'_tmp_{idx}_{uuid.uuid4().hex[:8]}.mp4'
        temp_clips.append(tmp)

        dur = get_video_duration(src)
        range_cfg = trim_ranges.get(fid) or {}
        start_offset = 0.0
        if range_cfg:
            start_offset = max(0.0, float(range_cfg.get('start', 0)))
            end = float(range_cfg.get('end', dur))
            end = min(end, dur)
            if end <= start_offset:
                raise ValueError("La fin doit etre superieure au debut pour chaque clip.")
            clip_max = end - start_offset
        else:
            requested = trim_overrides.get(fid)
            if requested:
                clip_max = min(dur, requested)
            elif max_dur and len(input_files) == 1:
                clip_max = max_dur
            else:
                clip_max = dur

        trim_dur = min(dur, clip_max)

        # Scale keeping aspect ratio then pad/crop to exact size
        vf = (
            f"scale={w}:{h}:force_original_aspect_ratio=increase,"
            f"crop={w}:{h},"
            f"setsar=1"
        )

        cmd = ['ffmpeg', '-y', '-i', str(src)]
        if start_offset > 0:
            cmd += ['-ss', str(start_offset)]
        if trim_dur < dur:
            cmd += ['-t', str(trim_dur)]
        cmd += [
            '-vf', vf,
            '-r', str(fps),
            *_video_encode_args(),
            *_audio_encode_args(),
            str(tmp)
        ]
        _run_subprocess(cmd, timeout=300, action='FFmpeg normalize')

    # Step 2: Concatenate clips with xfade transition if requested
    if len(temp_clips) == 1:
        import shutil
        shutil.copy(temp_clips[0], output_path)
    else:
        _concat_clips(temp_clips, output_path, transition, fps, w, h)

    # Step 3: Add title overlay if provided
    if ai_title:
        titled = OUTPUT_FOLDER / f'_titled_{uuid.uuid4().hex[:8]}.mp4'
        safe_title = ai_title.replace("'", "\\'").replace(':', '\\:')
        vf_title = (
            f"drawtext=text='{safe_title}':fontcolor=white:fontsize={w//20}:"
            f"bordercolor=black:borderw=3:"
            f"x=(w-text_w)/2:y=h-text_h-40:enable='lt(t,4)'"
        )
        cmd = [
            'ffmpeg', '-y', '-i', str(output_path),
            '-vf', vf_title,
            *_video_encode_args(),
            '-c:a', 'copy',
            str(titled)
        ]
        try:
            _run_subprocess(cmd, timeout=300, action='FFmpeg title overlay')
            import shutil
            shutil.move(str(titled), str(output_path))
        except Exception:
            if titled.exists():
                titled.unlink()
            raise

    # Cleanup temp clips
    for t in temp_clips:
        try:
            t.unlink()
        except Exception:
            pass


def _concat_clips(clips, output_path, transition, fps, w, h):
    """Concatenate clips using xfade transitions."""
    if transition == 'fade' and len(clips) >= 2:
        # Chain xfade filters
        trans_dur = 0.5
        durations = [get_video_duration(c) for c in clips]

        # Build complex filtergraph
        inputs = []
        for c in clips:
            inputs += ['-i', str(c)]

        # Label each stream
        n = len(clips)
        filt_parts = []
        offset = 0.0
        prev_v = '[0:v]'
        prev_a = '[0:a]'

        for i in range(1, n):
            offset += durations[i - 1] - trans_dur
            offset = max(offset, 0.01)
            out_v = f'[v{i}]' if i < n - 1 else '[vout]'
            out_a = f'[a{i}]' if i < n - 1 else '[aout]'
            filt_parts.append(
                f"{prev_v}[{i}:v]xfade=transition=fade:duration={trans_dur}:offset={offset:.3f}{out_v}"
            )
            filt_parts.append(
                f"{prev_a}[{i}:a]acrossfade=d={trans_dur}{out_a}"
            )
            prev_v = out_v
            prev_a = out_a

        filtergraph = ';'.join(filt_parts)
        cmd = (
            inputs +
            ['-filter_complex', filtergraph,
             '-map', '[vout]', '-map', '[aout]',
               *_video_encode_args(),
               '-c:a', 'aac', '-b:a', '128k',
             '-r', str(fps),
             '-y', str(output_path)]
        )
        _run_subprocess(['ffmpeg'] + cmd, timeout=600, action='FFmpeg xfade concat')
        return

    # Fallback: simple concat
    list_file = OUTPUT_FOLDER / f'_list_{uuid.uuid4().hex[:8]}.txt'
    with open(list_file, 'w') as f:
        for c in clips:
            f.write(f"file '{c.resolve()}'\n")
    cmd = [
        'ffmpeg', '-y', '-f', 'concat', '-safe', '0',
        '-i', str(list_file),
        *_video_encode_args(),
        '-c:a', 'aac', '-b:a', '128k',
        '-r', str(fps),
        str(output_path)
    ]
    _run_subprocess(cmd, timeout=600, action='FFmpeg concat')
    try:
        list_file.unlink()
    except Exception:
        pass


def _run_job(job_id, input_files, preset, transition, ai_title, trim_overrides, trim_ranges):
    """Worker thread that processes the video montage job."""
    try:
        jobs[job_id]['status'] = 'processing'
        output_path = OUTPUT_FOLDER / f'{job_id}.mp4'
        build_ffmpeg_montage(
            input_files,
            output_path,
            preset,
            transition,
            ai_title,
            trim_overrides,
            trim_ranges,
        )

        if output_path.exists() and output_path.stat().st_size > 0:
            jobs[job_id]['status'] = 'done'
            jobs[job_id]['output'] = str(output_path)
        else:
            jobs[job_id]['status'] = 'error'
            jobs[job_id]['error'] = 'Output file not generated. Check that ffmpeg is installed.'
    except Exception as exc:
        jobs[job_id]['status'] = 'error'
        jobs[job_id]['error'] = str(exc)


def _ai_suggest(video_paths, preset_label):
    """Call OpenAI to suggest a title for the montage (optional, best-effort)."""
    api_key = os.getenv('OPENAI_API_KEY')
    if not api_key:
        return None
    try:
        from openai import OpenAI
        client = OpenAI(api_key=api_key)
        n = len(video_paths)
        prompt = (
            f"I'm creating a professional video montage from {n} video clip(s) "
            f"formatted for {preset_label}. "
            "Suggest a short, catchy, engaging title (max 60 characters) for this montage. "
            "Reply with only the title, no quotes, no explanation."
        )
        response = client.chat.completions.create(
            model='gpt-4o-mini',
            messages=[{'role': 'user', 'content': prompt}],
            max_tokens=60,
        )
        return response.choices[0].message.content.strip()
    except Exception:
        return None


# ─── Routes ──────────────────────────────────────────────────────────────────

@app.route('/')
def index():
    return render_template('index.html', formats=FORMAT_PRESETS)


@app.route('/api/formats')
def api_formats():
    return jsonify(FORMAT_PRESETS)


@app.route('/api/upload', methods=['POST'])
def api_upload():
    """Upload one or more video files; returns list of file IDs."""
    if 'files' not in request.files:
        return jsonify({'error': 'No files part'}), 400
    files = request.files.getlist('files')
    if not files or all(f.filename == '' for f in files):
        return jsonify({'error': 'No files selected'}), 400

    saved = []
    for f in files:
        if f and allowed_file(f.filename):
            fid = uuid.uuid4().hex
            ext = secure_filename(f.filename).rsplit('.', 1)[-1].lower()
            dest = UPLOAD_FOLDER / f'{fid}.{ext}'
            f.save(dest)
            info = get_video_info(dest)
            uploaded_meta[fid] = {
                'filename': f.filename,
                'duration': info.get('duration', 0),
            }
            saved.append({'id': fid, 'filename': f.filename, 'path': str(dest), **info})
        else:
            return jsonify({'error': f'File type not allowed: {f.filename}'}), 400

    return jsonify({'files': saved})


@app.route('/api/process', methods=['POST'])
def api_process():
    """Start a montage processing job."""
    data = request.get_json()
    if not data:
        return jsonify({'error': 'Invalid JSON'}), 400

    file_ids = data.get('file_ids', [])
    preset = data.get('preset', 'youtube_shorts')
    transition = data.get('transition', 'fade')
    use_ai_title = data.get('use_ai_title', True)
    trim_overrides = data.get('trim_overrides') or {}
    trim_ranges = data.get('trim_ranges') or {}

    if not file_ids:
        return jsonify({'error': 'No file IDs provided'}), 400
    if preset not in FORMAT_PRESETS:
        return jsonify({'error': 'Unknown preset'}), 400

    # Resolve actual paths
    input_files = []
    for fid in file_ids:
        matches = list(UPLOAD_FOLDER.glob(f'{fid}.*'))
        if not matches:
            return jsonify({'error': f'File not found: {fid}'}), 404
        input_files.append({'id': fid, 'path': matches[0]})

    cleaned_overrides = {}
    for fid, raw in trim_overrides.items():
        if fid not in file_ids:
            continue
        try:
            value = float(raw)
            if value > 0:
                cleaned_overrides[fid] = value
        except (TypeError, ValueError):
            continue

    cleaned_ranges = {}
    for fid, raw in trim_ranges.items():
        if fid not in file_ids or not isinstance(raw, dict):
            continue
        try:
            start = float(raw.get('start', 0))
            end = float(raw.get('end', 0))
        except (TypeError, ValueError):
            continue
        if end > 0 and end > start:
            cleaned_ranges[fid] = {'start': max(0.0, start), 'end': end}

    job_id = uuid.uuid4().hex
    ai_title = None
    if use_ai_title:
        ai_title = _ai_suggest([item['path'] for item in input_files], FORMAT_PRESETS[preset]['label'])

    jobs[job_id] = {
        'status': 'queued',
        'preset': preset,
        'file_count': len(input_files),
        'ai_title': ai_title,
    }

    t = threading.Thread(
        target=_run_job,
        args=(job_id, input_files, preset, transition, ai_title, cleaned_overrides, cleaned_ranges),
        daemon=True
    )
    t.start()

    return jsonify({'job_id': job_id, 'ai_title': ai_title})


@app.route('/api/job/<job_id>')
def api_job_status(job_id):
    """Poll job status."""
    job = jobs.get(job_id)
    if not job:
        return jsonify({'error': 'Job not found'}), 404
    return jsonify(job)


@app.route('/api/download/<job_id>')
def api_download(job_id):
    """Download the processed video."""
    job = jobs.get(job_id)
    if not job or job.get('status') != 'done':
        return jsonify({'error': 'Not ready'}), 404
    output_path = Path(job['output'])
    preset = job.get('preset', 'montage')
    filename = f'ona_video_{preset}.mp4'
    return send_file(str(output_path), as_attachment=True, download_name=filename, mimetype='video/mp4')


@app.route('/api/preview/<job_id>')
def api_preview(job_id):
    """Stream the processed video for inline preview."""
    job = jobs.get(job_id)
    if not job or job.get('status') != 'done':
        return jsonify({'error': 'Not ready'}), 404
    output_path = Path(job['output'])
    return send_file(str(output_path), mimetype='video/mp4')


if __name__ == '__main__':
    app.run(debug=True, host='0.0.0.0', port=5000)
