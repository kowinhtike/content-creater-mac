(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const input = $('#inputText');
  const output = $('#outputText');
  const liveToggle = $('#liveToggle');
  const toastEl = $('#toast');
  // Present only when hosted inside the native Mac shell. Browsers keep the original paths.
  const native = window.webkit?.messageHandlers || null;

  const STATE_KEY = 'md2plain-options-v3';
  const OPTION_KEYS = ['images', 'lists', 'code', 'tables', 'collapse'];
  const defaultOptions = { images: true, lists: true, code: true, tables: true, collapse: true };

  const SAMPLE = [
    '# Facebook အတွက် Content ရေးနည်း',
    '',
    '**Gemini** က ထုတ်ပေးတဲ့ markdown ကို ဒီနေရာမှာ ကူးထည့်ပါ။',
    '',
    '## အဆင့် ၃ ဆင့်',
    '1. **Heading** တွေကနေ `#` ဖြုတ်ပေးမယ်',
    '2. *Italic* နဲ့ **Bold** ကနေ `*` တွေ ဖြုတ်ပေးမယ်',
    '3. [Link နာမည်](https://example.com) ကနေ URL တစ်ခုတည်း ပြန်ထုတ်ပေးမယ်',
    '',
    '> ⚠️ Facebook မှာ markdown render မဖြစ်တာကြောင့် Plain Text ပဲ တင်ရပါမယ်။',
    '',
    '- ✅ အဆင်သင့် copy လုပ်လို့ရပြီ',
    '- ✅ Emoji တွေ မပျက်ဘဲ ကျန်နေမယ်',
    '',
    '```js',
    'const clean = "ကူးထည့်ရုံပါပဲ";',
    '```',
    '',
    '---',
    '',
    'စိတ်ကြိုက် ပြင်ဆင်ပြီးရင် **Copy** နှိပ်ပြီး Facebook မှာ paste လုပ်ပါ။'
  ].join('\n');

  // ---------- helpers ----------
  const START = '\uE000';
  const END = '\uE001';
  const token = (kind, index) => `${START}${kind}${index}${END}`;

  function restore(text, kind, values) {
    const pattern = new RegExp(`${START}${kind}(\\d+)${END}`, 'g');
    return text.replace(pattern, (_match, index) => values[Number(index)] ?? '');
  }

  function toast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('show');
    clearTimeout(toast.messageTimer);
    toast.messageTimer = setTimeout(() => toastEl.classList.remove('show'), 2300);
  }

  // ---------- converter ----------
  function convertMarkdown(raw, options) {
    let text = String(raw || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u200B-\u200D\uFEFF]/g, '');

    // Protect fenced code blocks so markdown inside them stays untouched.
    const fences = [];
    const stashFence = (body) => {
      fences.push(options.code ? body.replace(/^\n+|\n+$/g, '') : '');
      return token('F', fences.length - 1);
    };
    text = text.replace(
      /(^|\n)[ \t]*(`{3,}|~{3,})[ \t]*[^\n]*\n([\s\S]*?)\n[ \t]*\2[ \t]*(?=\n|$)/g,
      (_match, lead, _marker, body) => lead + stashFence(body)
    );
    text = text.replace(
      /(^|\n)[ \t]*(`{3,}|~{3,})[ \t]*[^\n]*\n([\s\S]*)$/g,
      (_match, lead, _marker, body) => lead + stashFence(body)
    );

    // Protect inline code spans.
    const codes = [];
    const stashCode = (body) => {
      codes.push(options.code ? body : '');
      return token('C', codes.length - 1);
    };
    text = text.replace(/``([^`]+)``/g, (_match, body) => stashCode(body));
    text = text.replace(/`([^`\n]+)`/g, (_match, body) => stashCode(body));

    // Protect backslash-escaped characters before stripping markdown syntax.
    const escaped = [];
    text = text.replace(/\\([\\`*_{}\[\]()#+\-.!|>~])/g, (_match, char) => {
      escaped.push(char);
      return token('E', escaped.length - 1);
    });

    // Setext headings (Title + === / ---).
    text = text.replace(/^([^\n]*\S)[ \t]*\n[ \t]*={2,}[ \t]*$/gm, '$1');
    text = text.replace(/^([^\n]*\S)[ \t]*\n[ \t]*-{2,}[ \t]*$/gm, '$1');

    text = text.replace(/<br\s*\/?>/gi, '\n');

    // Tables: drop alignment row, flatten cells.
    if (options.tables) {
      text = text.replace(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/gm, '');
      text = text.replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_match, cells) =>
        cells.split('|').map((cell) => cell.trim()).filter(Boolean).join(' · ')
      );
    }

    // ATX headings, blockquotes, horizontal rules.
    text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+(.*?)[ \t]+#+[ \t]*$/gm, '$1');
    text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '');
    text = text.replace(/^[ \t]{0,3}>[ \t]?/gm, '');
    text = text.replace(/^[ \t]{0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, '');

    // List bullets and task markers.
    text = text.replace(/^([ \t]*)[-+*][ \t]+(?:\[([ xX])\][ \t]+)?/gm, (_match, indent, task) => {
      if (task !== undefined) return `${indent}${task.toLowerCase() === 'x' ? '✓ ' : '• '}`;
      return options.lists ? `${indent}• ` : indent;
    });

    // Reduce every link form to the bare URL, then protect it from the bare-URL pass below.
    const links = [];
    const cleanUrl = (value) => String(value).replace(/^\/+/, '');
    const stashLink = (value) => {
      links.push(cleanUrl(value));
      return token('L', links.length - 1);
    };

    // Reference link definitions, then images and links.
    text = text.replace(/^[ \t]{1,}\[[^\]]+\]:[ \t]*\S+.*$/gm, '');
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g,
      (_match, alt) => (options.images ? alt : '')
    );
    text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g,
      (_match, _label, url) => stashLink(url)
    );
    text = text.replace(/<((?:https?:\/\/|mailto:)[^>]+)>/g,
      (_match, url) => stashLink(url)
    );
    text = text.replace(/(^|[^\w])(https?:\/\/[^\s<>()]+)/g,
      (_match, lead, url) => lead + stashLink(url)
    );

    // Bold / italic / strikethrough / underscore variants.
    text = text.replace(/\*\*\*([^\n]+?)\*\*\*/g, '$1')
      .replace(/___([^\n]+?)___/g, '$1')
      .replace(/\*\*([^\n]+?)\*\*/g, '$1')
      .replace(/__([^\n]+?)__/g, '$1')
      .replace(/~~([^\n]+?)~~/g, '$1')
      .replace(/\*([^\s*][^*\n]*[^\s*]|[^\s*])\*/g, '$1')
      .replace(/\b_([^_\n]+)_\b/g, '$1');

    // Entities and leftover HTML tags.
    text = text.replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'");
    text = text.replace(/<\/?[A-Za-z][^>]*>/g, '');

    // Whitespace cleanup before restoring multi-line code blocks.
    text = text.replace(/[ \t]+$/gm, '');
    if (options.collapse) text = text.replace(/\n{3,}/g, '\n\n');
    text = text.replace(/^\n+/, '').replace(/\n+$/, '').trim();

    text = restore(text, 'F', fences);
    text = restore(text, 'C', codes);
    text = restore(text, 'L', links);
    text = restore(text, 'E', escaped);

    // Final sweep: even oddly formed links inside code spans become one plain URL.
    text = text.replace(/\[([^\]\n]*)\]\(([^\s)]*https?:\/\/[^\s)]+)\)/g, (_match, _label, url) => cleanUrl(url));
    text = text.replace(/\[(https?:\/\/[^\s\]]+)\)/g, (_match, url) => cleanUrl(url));
    text = text.replace(/(^|[^\w])\/+https?:\/\//g, '$1https://');
    return text;
  }

  // ---------- UI wiring ----------
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch { saved = {}; }
  OPTION_KEYS.forEach((key) => {
    const box = document.querySelector(`[data-opt="${key}"]`);
    box.checked = typeof saved[key] === 'boolean' ? saved[key] : defaultOptions[key];
    box.addEventListener('change', () => {
      const state = {};
      OPTION_KEYS.forEach((k) => { state[k] = document.querySelector(`[data-opt="${k}"]`).checked; });
      try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
      if (liveToggle.checked) runConvert(true);
    });
  });

  try { liveToggle.checked = saved.live !== false; } catch { liveToggle.checked = true; }
  liveToggle.addEventListener('change', () => {
    try { localStorage.setItem(STATE_KEY, JSON.stringify({ ...saved, live: liveToggle.checked })); } catch { /* ignore */ }
    if (liveToggle.checked) runConvert(true);
  });

  let debounceTimer;
  input.addEventListener('input', () => {
    updateInputMeta();
    if (liveToggle.checked) {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => runConvert(true), 140);
    }
  });

  function currentOptions() {
    const options = {};
    OPTION_KEYS.forEach((key) => { options[key] = document.querySelector(`[data-opt="${key}"]`).checked; });
    return options;
  }

  function updateInputMeta() {
    $('#inputMeta').textContent = `${input.value.length} chars`;
  }

  function updateOutputMeta() {
    const text = output.value;
    const words = (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
    $('#outputMeta').textContent = `${text.length} chars · ${words} words`;
  }

  function runConvert(silent = false) {
    output.value = convertMarkdown(input.value, currentOptions());
    updateOutputMeta();
    if (!silent && input.value.trim()) toast('ပြောင်းပြီးပါပြီ — Copy လုပ်လို့ရပါပြီ');
  }

  $('#convertBtn').addEventListener('click', () => runConvert());

  $('#copyBtn').addEventListener('click', async () => {
    if (!output.value.trim()) { toast('ပထမဆုံး Convert လုပ်ပါ'); return; }
    if (native?.macCopy) {
      try {
        const ok = await native.macCopy.postMessage({ text: output.value });
        toast(ok ? 'Copy ပြီးပါပြီ — Facebook မှာ paste လုပ်ပါ ✓' : 'Copy မလုပ်နိုင်ပါ');
      } catch { toast('Copy မလုပ်နိုင်ပါ'); }
      return;
    }
    try {
      await navigator.clipboard.writeText(output.value);
      toast('Copy ပြီးပါပြီ — Facebook မှာ paste လုပ်ပါ ✓');
    } catch {
      output.focus();
      output.select();
      const ok = document.execCommand('copy');
      toast(ok ? 'Copy ပြီးပါပြီ ✓' : 'ကိုယ်တိုင် ရွေးပြီး ကူးပါ');
    }
  });

  $('#pasteBtn').addEventListener('click', async () => {
    if (native?.macPaste) {
      try {
        const text = await native.macPaste.postMessage({});
        if (typeof text === 'string' && text.length) {
          input.value = text;
          updateInputMeta();
          runConvert(true);
          toast('Clipboard ကနေ ထည့်ပြီးပါပြီ');
        } else toast('Clipboard ထဲမှာ စာမရှိပါ');
      } catch { toast('Clipboard ဖတ်လို့ မရပါ'); }
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      input.value = text;
      updateInputMeta();
      runConvert(true);
      toast('Clipboard ကနေ ထည့်ပြီးပါပြီ');
    } catch {
      toast('⌘ / Ctrl + V နဲ့ ကိုယ်တိုင် paste လုပ်ပါ');
      input.focus();
    }
  });

  function readFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      input.value = String(reader.result || '');
      updateInputMeta();
      runConvert(true);
      toast(`${file.name} ဖတ်ပြီးပါပြီ`);
    };
    reader.onerror = () => toast('ဖိုင် ဖတ်လို့ မရပါ');
    reader.readAsText(file);
  }

  $('#fileBtn').addEventListener('click', () => {
    if (native?.macOpen) { native.macOpen.postMessage({}); return; }
    $('#fileInput').click();
  });
  $('#fileInput').addEventListener('change', (event) => {
    readFile(event.target.files[0]);
    event.target.value = '';
  });

  const inputPanel = input.closest('.panel');
  ['dragenter', 'dragover'].forEach((type) => inputPanel.addEventListener(type, (event) => {
    event.preventDefault();
    inputPanel.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach((type) => inputPanel.addEventListener(type, (event) => {
    event.preventDefault();
    inputPanel.classList.remove('dragging');
  }));
  inputPanel.addEventListener('drop', (event) => readFile(event.dataTransfer.files[0]));

  $('#sampleBtn').addEventListener('click', () => {
    input.value = SAMPLE;
    updateInputMeta();
    runConvert(true);
    toast('ဥပမာ စာသား ထည့်ပြီးပါပြီ');
  });

  $('#clearBtn').addEventListener('click', () => {
    input.value = '';
    output.value = '';
    updateInputMeta();
    updateOutputMeta();
    input.focus();
    toast('အကုန် ဖျက်ပြီးပါပြီ');
  });

  $('#downloadBtn').addEventListener('click', () => {
    if (!output.value.trim()) { toast('ပထမဆုံး Convert လုပ်ပါ'); return; }
    if (native?.macSave) {
      native.macSave.postMessage({ text: output.value, filename: 'facebook-post.txt' });
      return;
    }
    const blob = new Blob([output.value], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'facebook-post.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('.txt ဖိုင် သိမ်းပြီးပါပြီ');
  });

  document.addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      runConvert();
    }
  });

  // Theme
  const root = document.documentElement;
  let theme = 'auto';
  try { theme = localStorage.getItem('md2plain-theme') || 'auto'; } catch { /* ignore */ }
  const applyTheme = (value) => {
    if (value === 'auto') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', value);
  };
  applyTheme(theme);

  // Native shell calls this after an Open panel or a file drag/drop.
  window.__md2plainLoadText = ({ text, name }) => {
    input.value = String(text || '');
    updateInputMeta();
    runConvert(true);
    toast(name ? `${name} ဖတ်ပြီးပါပြီ` : 'ဖိုင် ဖတ်ပြီးပါပြီ');
  };

  $('#supportLink').addEventListener('click', (event) => {
    event.preventDefault();
    const url = $('#supportLink').href;
    if (native?.macOpenLink) { native.macOpenLink.postMessage({ url }); return; }
    window.open(url, '_blank', 'noopener');
  });

  $('#themeToggle').addEventListener('click', () => {
    const isDark = root.getAttribute('data-theme') === 'dark' ||
      (!root.hasAttribute('data-theme') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    theme = isDark ? 'light' : 'dark';
    applyTheme(theme);
    try { localStorage.setItem('md2plain-theme', theme); } catch { /* ignore */ }
  });

  updateInputMeta();
  updateOutputMeta();
})();
