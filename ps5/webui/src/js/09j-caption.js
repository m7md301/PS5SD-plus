  // ---------- Caption: the loaded vision model reads a picture of the gallery ----------
  // POST /sdcpp/v1/txt_gen with "image" (since 1.15.0): Qwen3-VL with its vision weights (--llm_vision)
  // writes what the picture shows. The viewer's Caption button is there for an image while
  // /sdcpp/v1/capabilities says text_generation.llm.vision. The text can be copied, put into the prompt
  // box, or kept with the file in its metadata, like its name and tags are kept
  // (POST /ps5sd/v1/app/gallery/labels {"caption"}).
  // A plain user message: a system prompt ("You describe pictures for an image generator...") made the
  // model stop at once on some pictures and write a link on others (docs/CONSOLE.md, 2026-12-24).
  var CAP_ASK = 'Describe this image in detail, in English. Do not include any links.';
  var CAP_TOKENS = 120;
  var CAP_MAX = 1000;
  var cap = {
    can: false,      // the loaded text encoder reads pictures (its vision weights are loaded)
    llm: '',
    maxTokens: 512,
    item: null,      // the gallery item the dialog is about
    job: '',         // the caption job this page follows; 'post' while the request is under way
    timer: 0,
    looking: false,
    fails: 0,
    stop: false,
    queued: false,
    tokens: 0,
    total: 0,
    saved: '',       // the caption kept with the file when the dialog opened
    note: ''         // "Saved with the file." and the like, under the text
  };

  // What /sdcpp/v1/capabilities says (22-server-info.js); null from a server without the route.
  function capCaps(tg) {
    var llm = tg && tg.llm;
    cap.can = !!(tg && tg.available && llm && llm.instruct && llm.vision);
    var arch = llm && llm.arch === 'qwen3vl' ? 'Qwen3-VL' : '';
    cap.llm = arch ? arch + (llm.size ? ' ' + llm.size : '') : llm && llm.name ? String(llm.name) : '';
    var lim = tg && tg.limits;
    if (lim && lim.max_tokens > 0) cap.maxTokens = lim.max_tokens;
    drawLbCap(st.lb >= 0 ? lbItem() : null);
    if (cap.item) capDraw();
  }

  // The Caption button in the viewer: images only, while the model reads pictures.
  function drawLbCap(it) {
    var on = cap.can && !!it && !isVideo(it);
    show('lb-cap', on, 'inline-block');
  }

  function openCaption() {
    var it = lbItem();
    if (!it || isVideo(it)) return;
    cap.item = it;
    cap.job = '';
    cap.saved = it.caption || '';
    cap.note = '';
    text($('cap-file'), it.name);
    $('cap-text').value = it.caption || '';
    show('capdlg', true, 'flex');
    capDraw();
    try { $(cap.can ? 'cap-run' : 'cap-cancel').focus(); } catch (e) {}
  }

  function closeCaption() {
    var job = cap.job;
    cap.item = null;
    cap.job = '';
    clearTimeout(cap.timer);
    show('capdlg', false);
    if (job && job !== 'post') {
      req('POST', '/sdcpp/v1/jobs/' + job + '/cancel', {}, function () {}, 20000);
    }
    try { $('lb-cap').focus(); } catch (e) {}
  }

  function capDraw() {
    if (!cap.item) return;
    var run = !!cap.job, t = trimmed($('cap-text').value);
    $('cap-run').disabled = run;
    show('cap-run', cap.can && !run, 'inline-block');
    show('cap-stop', run, 'inline-block');
    $('cap-stop').disabled = cap.stop;
    $('cap-copy').disabled = !t;
    $('cap-prompt').disabled = !t || run;
    $('cap-save').disabled = run || t === cap.saved || (!t && !cap.saved);
    if (run) {
      text($('cap-state'), cap.stop ? 'Stopping…'
        : cap.queued ? 'The caption waits for the job that runs…'
        : cap.tokens > 0 && cap.total > 0 ? 'Reading the picture… ' + cap.tokens + ' of up to ' + cap.total + ' tokens'
        : 'Reading the picture…');
    } else if (cap.note) {
      text($('cap-state'), cap.note);
    } else if (!cap.can) {
      text($('cap-state'), 'The loaded model cannot read pictures' + (cap.llm ? ' (' + cap.llm + ')' : '') + '.');
    } else {
      text($('cap-state'), '');
    }
  }

  // The picture as a data URL: the gallery's own file, read in the page (it is same-origin).
  function capRunText() {
    if (cap.job || !cap.can || !cap.item) return;
    if (st.mdl && st.mdl.standby) { toast('No model is loaded. Pick or download one first.'); return; }
    var x = new XMLHttpRequest();
    x.open('GET', cap.item.url, true);
    x.responseType = 'blob';
    x.setRequestHeader('X-PS5SD-Request', '1');
    x.onload = function () {
      if (x.status !== 200 || !x.response) { toast('Could not read the picture.', 5000); return; }
      var r = new FileReader();
      r.onload = function () { capSend(String(r.result)); };
      r.onerror = function () { toast('Could not read the picture.', 5000); };
      r.readAsDataURL(x.response);
    };
    x.onerror = function () { toast('Could not read the picture.', 5000); };
    x.send();
  }

  function capSend(dataUrl) {
    if (!cap.item) return;
    cap.job = 'post';
    cap.stop = false;
    cap.queued = false;
    cap.tokens = 0;
    cap.total = Math.min(CAP_TOKENS, cap.maxTokens);
    cap.note = '';
    capDraw();
    req('POST', '/sdcpp/v1/txt_gen', {
      messages: [{ role: 'user', content: CAP_ASK }],
      max_tokens: cap.total,
      image: dataUrl
    }, function (code, data) {
      if (code !== 202 || !data || !data.id) {
        capEnd();
        if (code === 422) loadInfo();   // the model changed: the button follows the new one
        toast(errText(code, data, 'Could not start the caption'), 6000);
        return;
      }
      cap.job = data.id;
      cap.queued = true;
      if (cap.stop) { capCancel(); return; }
      capLater(600);
    }, 120000);
  }

  function capEnd() {
    clearTimeout(cap.timer);
    cap.job = '';
    cap.looking = false;
    cap.stop = false;
    capDraw();
  }

  function capLater(ms) {
    clearTimeout(cap.timer);
    cap.timer = setTimeout(capLook, ms);
  }

  // The event stream names the job that runs with its step: for a text job the tokens it wrote.
  function capProgress(d) {
    if (!cap.job || d.job !== cap.job) return;
    cap.queued = false;
    if (d.steps > 0) { cap.tokens = d.step; cap.total = d.steps; }
    capDraw();
  }

  function capLook() {
    var job = cap.job;
    if (!job || job === 'post' || cap.looking) return;
    cap.looking = true;
    req('GET', '/sdcpp/v1/jobs/' + job, null, function (code, data) {
      if (job !== cap.job) return;
      cap.looking = false;
      if (code === 404 || code === 410) { capEnd(); toast('The server no longer has the caption job.', 5000); return; }
      if (code !== 200 || !data) {
        if (++cap.fails > 60) { capEnd(); toast('Lost the connection to the server.', 5000); return; }
        capLater(2000);
        return;
      }
      cap.fails = 0;
      if (data.status === 'completed') { capDone(data.result || {}); return; }
      if (data.status === 'failed' || data.status === 'cancelled') {
        var stopped = cap.stop || data.status === 'cancelled';
        capEnd();
        if (data.error && data.error.code === 'llm_unavailable') loadInfo();
        toast(stopped ? 'Caption stopped.' : errMessage(data) || 'The caption failed.', stopped ? 3000 : 6000);
        return;
      }
      cap.queued = data.status === 'queued';
      var p = data.progress;
      if (!cap.queued && p && p.unit === 'tokens' && p.total > 0) { cap.tokens = p.completed || 0; cap.total = p.total; }
      capDraw();
      capLater(1500);
    }, 20000);
  }

  function capDone(result) {
    capEnd();
    var out = String(result.text || '').replace(/[\s\S]*?<\/think>/g, '').replace(/\s+/g, ' ');
    out = trimmed(out.replace(/^[\s:：,，.。;；-]+/, ''));
    if (out.length > CAP_MAX) out = trimmed(out.substring(0, CAP_MAX));
    if (!out) { toast('The model wrote no caption.', 5000); return; }
    $('cap-text').value = out;
    cap.note = 'Written by ' + (cap.llm || 'the text encoder') +
      (result.ms > 0 ? ' in ' + (Math.round(result.ms / 100) / 10) + ' s' : '') + '.' +
      (result.finish_reason === 'length' ? ' It stopped at the token limit.' : '');
    capDraw();
  }

  function capCancel() {
    var job = cap.job;
    if (!job) return;
    cap.stop = true;
    capDraw();
    if (job === 'post') return;   // the request's answer cancels it
    req('POST', '/sdcpp/v1/jobs/' + job + '/cancel', {}, function () {
      if (job === cap.job) capLater(300);
    }, 20000);
  }

  function capCopy() {
    var t = trimmed($('cap-text').value);
    if (t) copyText(t, 'The caption');
  }

  function capToPrompt() {
    var t = trimmed($('cap-text').value.replace(/\s+/g, ' '));
    if (!t) return;
    closeCaption();
    closeLb();
    setView('create');
    var randOff = randomBooks() !== null;
    if (randOff) bkRandSet(false);
    $('prompt').value = t;
    persist();
    toast('The caption is in the prompt.' + (randOff ? ' Random prompt for each image is off now.' : ''), 4000);
  }

  function capSave() {
    var it = cap.item;
    if (!it) return;
    var t = trimmed($('cap-text').value.replace(/\s+/g, ' '));
    if (!t && !cap.saved) return;
    $('cap-save').disabled = true;
    req('POST', APP + '/gallery/labels', { name: it.name, caption: t }, function (code, data) {
      if (!cap.item || cap.item !== it) return;
      if (code !== 200 || !data) { capDraw(); toast(errText(code, data, 'Could not save the caption'), 6000); return; }
      if (data.title || (data.tags && data.tags.length) || data.fav || data.caption) {
        galleryLabels[it.name] = { title: data.title || '', tags: data.tags || [], fav: !!data.fav, caption: data.caption || '' };
      } else {
        delete galleryLabels[it.name];
      }
      labelItem(it);
      cap.saved = it.caption || '';
      cap.note = cap.saved ? 'Saved with the file.' : 'Caption cleared.';
      capDraw();
      drawGallery();
      if (st.lb >= 0 && lbItem() === it) drawLbInfo(it);
      toast(cap.saved ? 'The caption is saved with the file.' : 'The caption is cleared.');
    }, 30000);
  }

  function capLeave() {
    var job = cap.job;
    if (!job || job === 'post' || !window.fetch) return;
    try {
      window.fetch('/sdcpp/v1/jobs/' + job + '/cancel', {
        method: 'POST', keepalive: true, credentials: 'same-origin',
        headers: { 'X-PS5SD-Request': '1', 'Content-Type': 'application/json' }, body: '{}'
      });
    } catch (x) {}
  }

  function initCaption() {
    if (window.addEventListener) window.addEventListener('pagehide', capLeave);
    $('lb-cap').onclick = openCaption;
    $('cap-run').onclick = capRunText;
    $('cap-stop').onclick = capCancel;
    $('cap-copy').onclick = capCopy;
    $('cap-prompt').onclick = capToPrompt;
    $('cap-save').onclick = capSave;
    $('cap-cancel').onclick = closeCaption;
    $('cap-text').oninput = function () { if (!cap.job) cap.note = ''; capDraw(); };
    drawLbCap(null);
  }
