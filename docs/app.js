(() => {
  'use strict';

  const STORAGE_KEY = 'scenest_saved_events_v1';
  const TIMEZONE = 'America/Denver';

  const state = {
    events: [],
    meta: null,
    editions: [],
    activeEditionSlug: null,
    archiveViewMode: 'readable', // 'readable' | 'panels'
    activeView: 'calendar',
    calendarMode: 'list', // 'list' | 'month'
    calendarScope: 'events', // 'events' | 'onview'
    eventsVisibleLimit: 30,
    monthYear: null, // { year, month } (0-indexed month)
    selectedDateKey: null,
    filters: {
      search: '',
      venue: 'all',
      neighborhood: 'all',
      date: 'all',
      customStart: null,
      customEnd: null,
      category: 'all',
      source: 'all',
      openingsOnly: false,
      savedOnly: false
    },
    guidesExpanded: false,
    savedIds: loadSavedIds(),
    lastTriggerEl: null,
    activeDrawerHash: null
  };

  function loadSavedIds() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  }

  function persistSavedIds() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...state.savedIds]));
    } catch {
      // Ignore storage quota errors
    }
    updateSavedCountUI();
  }

  function updateSavedCountUI() {
    const countEl = document.getElementById('saved-count');
    const exportBtn = document.getElementById('btn-export-saved');
    if (countEl) countEl.textContent = String(state.savedIds.size);
    // Keep Export Saved (.ics) hidden from view for now while we revisit the UX
    if (exportBtn) exportBtn.style.display = 'none';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.hidden = true;
    }, 2400);
  }

  function stripMarkdown(raw) {
    if (!raw) return '';
    return String(raw)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*\n]+)\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function formatInlineMarkdown(escapedText) {
    return escapedText
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/__([^_]+)__/g, '<strong>$1</strong>')
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s.,;:!?)]|$)/g, '$1<em>$2</em>');
  }

  /**
   * Safely render markdown (**bold**, *italic*, links) and break single-block
   * walls of text into scannable paragraphs.
   */
  function formatRichText(raw) {
    if (!raw) return '';
    const normalized = String(raw).replace(/\r\n/g, '\n').trim();
    const initialBlocks = normalized
      .split(/\n{2,}|\n(?=[A-Z*•\-])/)
      .map(b => b.trim())
      .filter(Boolean);

    // Split on sentence-ending punctuation followed by whitespace + capital letter,
    // without ever dropping characters or breaking on abbreviations like "p.m." / "St." / "Dr."
    const splitSentences = text => {
      const sentences = [];
      const abbrevRe = /(?:a\.m|p\.m|dr|mr|mrs|ms|st|ave|rd|blvd|vs|etc|jr|sr|u\.s|n\.m|no|vol|fig|ca)\.$/i;
      let start = 0;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if ((ch === '.' || ch === '!' || ch === '?') && i + 2 < text.length && /\s/.test(text[i + 1])) {
          const slice = text.slice(start, i + 1);
          const nextNonSpace = text.slice(i + 1).match(/^\s+(\S)/);
          const isCapitalNext = nextNonSpace && /[A-Z"“']/.test(nextNonSpace[1]);
          if (isCapitalNext && !abbrevRe.test(slice.trim())) {
            sentences.push(slice.trim());
            start = i + 1;
            while (start < text.length && /\s/.test(text[start])) start++;
            i = start - 1;
          }
        }
      }
      const tail = text.slice(start).trim();
      if (tail) sentences.push(tail);
      return sentences;
    };

    const paragraphs = [];
    for (const block of initialBlocks) {
      if (block.length <= 360) {
        paragraphs.push(block);
        continue;
      }
      const sentences = splitSentences(block);
      let chunk = '';
      let sentenceCount = 0;
      for (const s of sentences) {
        chunk = chunk ? `${chunk} ${s}` : s;
        sentenceCount++;
        if (sentenceCount >= 3 || chunk.length >= 340) {
          paragraphs.push(chunk.trim());
          chunk = '';
          sentenceCount = 0;
        }
      }
      if (chunk.trim()) paragraphs.push(chunk.trim());
    }

    return paragraphs
      .map(p => `<p>${formatInlineMarkdown(escapeHtml(p))}</p>`)
      .join('');
  }

  function getMapsUrl(venue, address) {
    const query = [venue, address, 'Santa Fe, NM'].filter(Boolean).join(', ');
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
    if (isIOS) {
      return `https://maps.apple.com/?q=${encodeURIComponent(query)}`;
    }
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  }

  function venueHtml(venue, venueUrl) {
    if (venueUrl && /^https?:\/\//i.test(venueUrl)) {
      return `<a class="venue-link" href="${escapeHtml(venueUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(venue)}</a>`;
    }
    return `<strong>${escapeHtml(venue)}</strong>`;
  }

  function addressMapHtml(venue, address) {
    const cleanAddr = address && address.trim().toLowerCase() !== (venue || '').trim().toLowerCase()
      ? address.trim()
      : '';
    const label = cleanAddr || 'Map';
    const mapsUrl = getMapsUrl(venue, cleanAddr || address);
    const pinIcon = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="flex-shrink:0;"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`;
    return `<a class="map-link" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" title="Open in Maps">${pinIcon}<span>${escapeHtml(label)}</span></a>`;
  }

  function externalIconSvg() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
  }

  function heartIconSvg(filled = false) {
    return `<svg width="14" height="14" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`;
  }

  function shareIconSvg() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`;
  }

  function shareItem(type, item) {
    if (!item) return;
    const hashPrefix = type === 'pick' ? 'featured' : type === 'guide' ? 'guide' : 'event';
    const shareUrl = `${window.location.origin}${window.location.pathname}#${hashPrefix}/${encodeURIComponent(item.id)}`;
    const title = item.venue ? `${item.title} @ ${item.venue}` : item.title;

    if (navigator.share) {
      // Omit `text` because macOS Share Sheet's "Copy" glues `text` right after the `#hash` URL,
      // corrupting the deep-link ID with `%20...`. Passing only `{ title, url }` keeps the link clean.
      navigator.share({ title, url: shareUrl }).catch(err => {
        if (err && err.name !== 'AbortError') copyShareUrl(shareUrl);
      });
    } else {
      copyShareUrl(shareUrl);
    }
  }

  function copyShareUrl(url) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url)
        .then(() => showToast('Link copied to clipboard!'))
        .catch(() => fallbackCopyPrompt(url));
    } else {
      fallbackCopyPrompt(url);
    }
  }

  function fallbackCopyPrompt(url) {
    const input = document.createElement('input');
    input.value = url;
    document.body.appendChild(input);
    input.select();
    try {
      document.execCommand('copy');
      showToast('Link copied to clipboard!');
    } catch {
      window.prompt('Copy this link:', url);
    }
    input.remove();
  }

  function dateKeyInSantaFe(dateInput) {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(d);
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const day = parts.find(p => p.type === 'day')?.value;
    return `${y}-${m}-${day}`;
  }

  function initMonthState() {
    const todayKey = dateKeyInSantaFe(new Date());
    const [y, m] = todayKey.split('-').map(Number);
    state.monthYear = { year: y, month: m - 1 };
    state.selectedDateKey = todayKey;
  }

  function formatDayHeading(dateKey) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const localMidday = new Date(Date.UTC(y, m - 1, d, 19, 0, 0));
    const todayKey = dateKeyInSantaFe(new Date());
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowKey = dateKeyInSantaFe(tomorrow);

    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      weekday: 'long',
      month: 'long',
      day: 'numeric'
    }).format(localMidday);

    if (dateKey === todayKey) return `Today · ${formatted}`;
    if (dateKey === tomorrowKey) return `Tomorrow · ${formatted}`;
    return formatted;
  }

  function formatTime(ev) {
    if (ev.displayDate) return ev.displayDate;
    if (!ev.hasTime || ev.allDay) return 'All Day / Gallery Hours';
    const d = new Date(ev.startDate);
    const timeStr = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      hour: 'numeric',
      minute: '2-digit'
    }).format(d);
    if (ev.endDate) {
      const e = new Date(ev.endDate);
      const sameDay = dateKeyInSantaFe(d) === dateKeyInSantaFe(e);
      if (sameDay && e.getTime() > d.getTime()) {
        const endStr = new Intl.DateTimeFormat('en-US', {
          timeZone: TIMEZONE,
          hour: 'numeric',
          minute: '2-digit'
        }).format(e);
        return `${timeStr} – ${endStr}`;
      }
    }
    return timeStr;
  }

  function formatFullDateTime(ev) {
    if (ev.displayDate) return ev.displayDate;
    const d = new Date(ev.startDate);
    const dayStr = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(d);
    if (!ev.hasTime || ev.allDay) return `${dayStr} · Gallery Hours`;
    return `${dayStr} · ${formatTime(ev)}`;
  }

  function ribbonHtml(left, right, index = 0) {
    const tones = ['', 'tone-sand', 'tone-teal', 'tone-navy'];
    const toneClass = tones[index % tones.length];
    if (!right) {
      return `<div class="venue-ribbon"><span class="vr-left ${toneClass}">${escapeHtml(left)}</span></div>`;
    }
    return `
      <div class="venue-ribbon">
        <span class="vr-left ${toneClass}">${escapeHtml(left)}</span>
        <span class="vr-right">${escapeHtml(right)}</span>
      </div>
    `;
  }

  // ==================== GOOGLE CALENDAR & .ICS EXPORT (matching sf-playlist) ====================
  function toCalTimestamp(iso) {
    return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  }

  function getEventEndIso(ev) {
    const startMs = new Date(ev.startDate).getTime();
    if (ev.endDate && !ev.isOngoing) {
      const endMs = new Date(ev.endDate).getTime();
      if (!Number.isNaN(endMs) && endMs > startMs) return ev.endDate;
    }
    return new Date(startMs + 2 * 60 * 60 * 1000).toISOString();
  }

  function getGoogleCalendarUrl(ev) {
    const title = ev.venue ? `${ev.title} @ ${ev.venue}` : ev.title;
    const location = [ev.venue, ev.address, 'Santa Fe, NM'].filter(Boolean).join(', ');
    let details = `The Scenest — Santa Fe Art & Gallery Calendar: ${window.location.origin}${window.location.pathname}`;
    const body = ev.scenestWriteup || (Array.isArray(ev.writeup) ? ev.writeup.join('\n\n') : '') || ev.description || '';
    if (body) details += `\n\n${body.slice(0, 1200)}`;
    if (ev.listingUrl) details += `\n\nEvent link: ${ev.listingUrl}`;

    const dates = `${toCalTimestamp(ev.startDate)}/${toCalTimestamp(getEventEndIso(ev))}`;
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${dates}&details=${encodeURIComponent(details)}&location=${encodeURIComponent(location)}`;
  }

  function escapeIcs(text) {
    return String(text || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  function downloadIcs(eventsList, filename) {
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//The Scenest//Santa Fe Art Calendar//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH'
    ];
    for (const ev of eventsList) {
      if (!ev.startDate) continue;
      const startMs = new Date(ev.startDate).getTime();
      if (Number.isNaN(startMs)) continue;
      const endIso = getEventEndIso(ev);
      lines.push('BEGIN:VEVENT');
      lines.push(`UID:${ev.id}@scenest-online`);
      lines.push(`DTSTAMP:${toCalTimestamp(new Date().toISOString())}`);
      lines.push(`DTSTART:${toCalTimestamp(ev.startDate)}`);
      lines.push(`DTEND:${toCalTimestamp(endIso)}`);
      lines.push(`SUMMARY:${escapeIcs(ev.title)}`);
      lines.push(`LOCATION:${escapeIcs([ev.venue, ev.address, 'Santa Fe, NM'].filter(Boolean).join(', '))}`);
      const desc = ev.scenestWriteup || (Array.isArray(ev.writeup) ? ev.writeup.join('\n\n') : '') || ev.description || '';
      if (desc) lines.push(`DESCRIPTION:${escapeIcs(desc.slice(0, 800))}`);
      if (ev.listingUrl) lines.push(`URL:${ev.listingUrl}`);
      lines.push('END:VEVENT');
    }
    lines.push('END:VCALENDAR');

    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function calendarDropdownHtml(targetType, targetId, isButtonStyle = false) {
    const calIcon = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;
    const trigger = isButtonStyle
      ? `<button class="btn-outline btn-cal-trigger" data-cal-type="${targetType}" data-cal-id="${escapeHtml(targetId)}" type="button">${calIcon} Add to Calendar ▾</button>`
      : `<button class="icon-btn btn-cal-trigger" data-cal-type="${targetType}" data-cal-id="${escapeHtml(targetId)}" title="Add to calendar" aria-label="Add to calendar" type="button">${calIcon}</button>`;

    return `
      <span class="cal-dropdown-wrap">
        ${trigger}
        <div class="cal-dropdown-menu ${isButtonStyle ? 'open-down' : ''}" hidden>
          <button class="cal-dropdown-item" data-cal-action="google" data-cal-type="${targetType}" data-cal-id="${escapeHtml(targetId)}" type="button">
            <span>📅</span> Google Calendar
          </button>
          <button class="cal-dropdown-item" data-cal-action="ics" data-cal-type="${targetType}" data-cal-id="${escapeHtml(targetId)}" type="button">
            <span>⬇</span> Apple / Outlook (.ics)
          </button>
        </div>
      </span>
    `;
  }

  function closeAllCalMenus() {
    document.querySelectorAll('.cal-dropdown-menu').forEach(menu => {
      menu.hidden = true;
    });
    document.querySelectorAll('.has-open-menu').forEach(card => {
      card.classList.remove('has-open-menu');
    });
  }

  function findItemByTypeAndId(type, id) {
    if (type === 'pick') {
      const latest = state.editions[0];
      const pick = latest?.featuredPicks?.find(p => p.id === id);
      if (!pick) return null;
      return {
        ...pick,
        description: (pick.writeup || []).join('\n\n')
      };
    }
    if (type === 'guide') {
      for (const ed of state.editions) {
        for (const g of ed.guides || []) {
          const item = (g.items || []).find(i => i.id === id);
          if (item) return item;
        }
      }
      return null;
    }
    return state.events.find(e => e.id === id) || null;
  }

  // ==================== DATA LOADING ====================
  async function loadData() {
    initMonthState();
    try {
      const [eventsRes, editionsRes] = await Promise.all([
        fetch('events.json', { cache: 'no-store' }),
        fetch('editions.json', { cache: 'no-store' })
      ]);

      if (eventsRes.ok) {
        const payload = await eventsRes.json();
        state.meta = payload.meta || null;
        state.events = Array.isArray(payload.events) ? payload.events : [];
      }

      if (editionsRes.ok) {
        const edPayload = await editionsRes.json();
        state.editions = Array.isArray(edPayload.editions) ? edPayload.editions : [];
        state.activeEditionSlug = state.editions[0]?.slug || null;
      }
    } catch (err) {
      console.error('Failed to load calendar data:', err);
    }

    populateMasthead();
    populateFilterOptions();
    renderFeaturedSection();
    renderEvents();
    renderArchive();
    updateSavedCountUI();
    applyHashRoute();
  }

  function getLatestFeaturedEdition() {
    return state.editions.find(ed => ed.featuredPicks && ed.featuredPicks.length > 0) || state.editions[0];
  }

  function populateMasthead() {
    const latest = getLatestFeaturedEdition();
    if (latest) {
      const issueEl = document.getElementById('masthead-issue');
      const dateEl = document.getElementById('masthead-date');
      if (issueEl) issueEl.textContent = `No. ${latest.number}`;
      if (dateEl) dateEl.textContent = latest.shortDateLabel || latest.dateRangeLabel;
    }

    const updatedEl = document.getElementById('updated-meta');
    if (updatedEl && state.meta?.updatedAt) {
      const dt = new Date(state.meta.updatedAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      });
      const datedTotal = state.events.filter(e => !e.isOngoing).length;
      const ongoingTotal = state.events.filter(e => e.isOngoing).length;
      updatedEl.textContent = `Updated ${dt}`;
      const explainerEl = document.getElementById('calendar-explainer');
      if (explainerEl) {
        explainerEl.innerHTML = `<strong>${datedTotal}</strong> dated upcoming events across the next 12 months, plus <strong>${ongoingTotal}</strong> ongoing exhibitions grouped once under <strong>On View</strong>.`;
      }
    }

    const jumpCal = document.getElementById('jump-calendar-link');
    if (jumpCal) {
      jumpCal.innerHTML = `Calendar &darr;`;
    }
    const jumpGuides = document.getElementById('jump-guides-link');
    if (jumpGuides) {
      const firstGuide = latest?.guides?.[0];
      jumpGuides.hidden = !firstGuide;
      if (firstGuide) {
        const label = `${firstGuide.ribbonLeft || ''} ${firstGuide.ribbonRight || ''}`;
        jumpGuides.textContent = /pop[\s-]?up/i.test(label)
          ? 'Pop-Ups'
          : /holiday/i.test(label)
            ? 'Holidays'
            : 'Guide';
      }
    }

    // Weekly Epigraph Interlude
    const epiEl = document.getElementById('epigraph-interlude');
    if (epiEl && latest?.epigraph?.lines?.length) {
      const excerptLines = latest.epigraph.lines.slice(0, 4);
      epiEl.innerHTML = `
        <blockquote>${excerptLines.map(l => escapeHtml(l)).join('<br>')}</blockquote>
        <cite>${escapeHtml(latest.epigraph.attribution)}</cite>
      `;
      epiEl.hidden = false;
    } else if (epiEl) {
      epiEl.hidden = true;
    }
  }

  function populateFilterOptions() {
    const venueSelect = document.getElementById('venue-filter');
    if (venueSelect) {
      const venues = [...new Set(state.events.map(e => e.venue).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b)
      );
      venueSelect.innerHTML =
        `<option value="all">All Venues & Galleries (${venues.length})</option>` +
        venues.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
    }

    const areaGroup = document.getElementById('neighborhood-pills');
    if (areaGroup) {
      const areaOrder = [
        'Canyon Road',
        'Railyard & Guadalupe',
        'Plaza & Downtown',
        'Museum Hill',
        'Midtown & Siler',
        'Around Santa Fe'
      ];
      const presentAreas = new Set(state.events.map(e => e.neighborhood).filter(Boolean));
      const orderedAreas = areaOrder.filter(a => presentAreas.has(a));
      areaGroup.innerHTML =
        `<button class="pill active" data-value="all">All Areas</button>` +
        orderedAreas.map(a => `<button class="pill" data-value="${escapeHtml(a)}">${escapeHtml(a)}</button>`).join('');
    }

    const catGroup = document.getElementById('category-pills');
    if (catGroup) {
      const preferredOrder = [
        'Opening / Reception',
        'Exhibition',
        'Museum',
        'Photography',
        'Sculpture & Ceramics',
        'Drawing & Painting',
        'Mixed Media & Fiber',
        'Market / Pop-Up',
        'Talk / Tour',
        'Workshop'
      ];
      const present = new Set();
      for (const ev of state.events) {
        for (const c of ev.categories || []) present.add(c);
      }
      const ordered = preferredOrder.filter(c => present.has(c));
      catGroup.innerHTML =
        `<button class="pill active" data-value="all">All Types</button>` +
        ordered.map(c => `<button class="pill" data-value="${escapeHtml(c)}">${escapeHtml(c)}</button>`).join('');
    }
  }

  // ==================== FEATURED IN THE SCENEST (2-COL GRID + LEAD + GUIDE) ====================
  function renderFeaturedSection() {
    const grid = document.getElementById('featured-grid');
    const guidesWrap = document.getElementById('featured-guides');
    const eyebrow = document.getElementById('featured-eyebrow');
    const subtitle = document.getElementById('featured-edition-subtitle');
    if (!grid) return;

    const latest = getLatestFeaturedEdition();
    if (!latest || !latest.featuredPicks?.length) {
      grid.innerHTML = `<div class="empty-state">No featured newsletter picks imported yet.</div>`;
      if (guidesWrap) guidesWrap.innerHTML = '';
      return;
    }

    if (eyebrow) {
      eyebrow.textContent = `Weekly Picks from The Scenest · Issue No. ${latest.number} (${latest.dateRangeLabel})`;
    }
    if (subtitle) {
      subtitle.textContent = latest.subject;
    }

    // Always preserve the EXACT editorial order from The Scenest newsletter
    const picksWithOriginalIdx = latest.featuredPicks.map((pick, originalIdx) => ({ pick, originalIdx }));
    const isOddCount = picksWithOriginalIdx.length % 2 === 1;
    const nowMs = Date.now();

    grid.innerHTML = picksWithOriginalIdx
      .map(({ pick, originalIdx }, displayIdx) => {
        const isLead = isOddCount && displayIdx === 0;
        const isSaved = state.savedIds.has(pick.id);
        const excerpt = (pick.writeup || [])[0] || '';
        const isOnView = Boolean(pick.onViewLabel);
        const pickEndMs = pick.endDate ? new Date(pick.endDate).getTime() : pick.startDate ? new Date(pick.startDate).getTime() : NaN;
        const isPast = !isOnView && !Number.isNaN(pickEndMs) && pickEndMs < nowMs;

        const statusBadge = isOnView
          ? `<span class="featured-badge badge-onview">${escapeHtml(pick.onViewLabel)}</span>`
          : isPast
            ? `<span class="featured-badge badge-past">Past</span>`
            : `<span class="featured-badge">Featured</span>`;

        const mediaHtml = pick.imageUrl
          ? `<img src="${escapeHtml(pick.imageUrl)}" alt="${escapeHtml(pick.title)}" loading="lazy">`
          : `<div class="featured-card-placeholder">
               ${ribbonHtml(pick.ribbonLeft, pick.ribbonRight, originalIdx)}
               <span class="ph-note">${escapeHtml(pick.venue)}</span>
             </div>`;

        return `
          <article class="featured-card ${isLead ? 'featured-card--lead' : ''} ${isPast ? 'is-past' : ''}" data-pick-id="${escapeHtml(pick.id)}">
            <div class="featured-card-media">${mediaHtml}</div>
            <div class="featured-card-content">
              <div class="featured-meta-top">
                ${statusBadge}
                <span class="featured-card-date">${escapeHtml(pick.displayDate)}</span>
              </div>
              <h3 class="featured-card-title">${escapeHtml(pick.title)}</h3>
              <p class="featured-venue-line">
                ${venueHtml(pick.venue, pick.listingUrl)}
                <span>·</span> ${addressMapHtml(pick.venue, pick.address || '')}
              </p>
              <p class="featured-excerpt">${escapeHtml(excerpt)}</p>
              <div class="featured-card-footer">
                <button class="btn-link btn-read-pick" data-pick-id="${escapeHtml(pick.id)}" type="button">Read note &rarr;</button>
                <div class="icon-actions">
                  ${pick.listingUrl ? `<a class="icon-btn icon-btn-link" href="${escapeHtml(pick.listingUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(pick.sourceNote || 'Open event page')}" aria-label="Open event page">${externalIconSvg()}</a>` : ''}
                  ${pick.startDate ? calendarDropdownHtml('pick', pick.id, false) : ''}
                  <button class="icon-btn btn-share-item" data-share-type="pick" data-share-id="${escapeHtml(pick.id)}" title="Share" aria-label="Share" type="button">${shareIconSvg()}</button>
                  <button class="icon-btn btn-save-item ${isSaved ? 'saved' : ''}" data-save-id="${escapeHtml(pick.id)}" title="Save" aria-label="Save" type="button">${heartIconSvg(isSaved)}</button>
                </div>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    if (guidesWrap) {
      const guides = latest.guides || [];
      if (!guides.length) {
        guidesWrap.innerHTML = '';
        return;
      }

      guidesWrap.innerHTML = guides
        .map((g, gIdx) => {
          const allItems = g.items || [];
          const showAll = state.guidesExpanded || allItems.length <= 6;
          const visibleItems = showAll ? allItems : allItems.slice(0, 6);
          const remaining = allItems.length - 6;

          return `
            <div class="featured-guide-block">
              <div class="featured-guide-header">
                <div>
                  ${ribbonHtml(g.ribbonLeft, g.ribbonRight, gIdx + 1)}
                  <p class="featured-card-date" style="margin-top:6px;">${allItems.length} curated stops from Issue No. ${latest.number}</p>
                </div>
              </div>
              <div class="featured-guide-grid">
                ${visibleItems.map(item => {
                  const isSaved = state.savedIds.has(item.id);
                  const showAddr = item.address && item.address.trim().toLowerCase() !== item.venue.trim().toLowerCase();
                  return `
                    <article class="guide-card" data-guide-id="${escapeHtml(item.id)}">
                      <h4>${escapeHtml(item.title)}</h4>
                      <p class="guide-card-desc">${escapeHtml(item.description)}</p>
                      <p class="guide-card-meta">
                        <strong>${escapeHtml(item.venue)}</strong>${showAddr ? ` · ${addressMapHtml(item.venue, item.address)}` : ''}<br>
                        ${escapeHtml(item.displayDate)}
                      </p>
                      <div class="guide-card-footer">
                        <span class="source-chip">${escapeHtml((item.categories || ['Market / Pop-Up'])[0])}</span>
                        <div class="icon-actions">
                          <button class="icon-btn btn-share-item" data-share-type="guide" data-share-id="${escapeHtml(item.id)}" title="Share" aria-label="Share" type="button">${shareIconSvg()}</button>
                          <button class="icon-btn btn-save-item ${isSaved ? 'saved' : ''}" data-save-id="${escapeHtml(item.id)}" title="Save" aria-label="Save" type="button">${heartIconSvg(isSaved)}</button>
                        </div>
                      </div>
                    </article>
                  `;
                }).join('')}
              </div>
              ${allItems.length > 6 ? `<div class="featured-guide-more"><button class="btn-outline" id="btn-toggle-guides" type="button">${showAll ? 'Show fewer' : `Show all ${allItems.length} stops (+${remaining} more)`}</button></div>` : ''}
            </div>
          `;
        })
        .join('');
    }
  }

  // ==================== FILTERING ====================
  function getFilteredEvents() {
    const { search, venue, neighborhood, date, category, source, openingsOnly, savedOnly } = state.filters;
    const q = search.trim().toLowerCase();

    const now = new Date();
    const todayKey = dateKeyInSantaFe(now);
    const weekEnd = new Date(now);
    weekEnd.setDate(weekEnd.getDate() + 7);
    const weekEndKey = dateKeyInSantaFe(weekEnd);
    const monthPrefix = todayKey.slice(0, 7);

    const denverWeekday = new Intl.DateTimeFormat('en-US', {
      timeZone: TIMEZONE,
      weekday: 'short'
    }).format(now);
    const weekdayIndex = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[denverWeekday] ?? 0;
    const daysToFri = weekdayIndex === 0 || weekdayIndex >= 5 ? 0 : 5 - weekdayIndex;
    const friStart = new Date(now);
    friStart.setDate(friStart.getDate() + daysToFri);
    const sunEnd = new Date(friStart);
    sunEnd.setDate(sunEnd.getDate() + (weekdayIndex === 0 ? 0 : weekdayIndex === 6 ? 1 : 2));
    const friKey = dateKeyInSantaFe(friStart);
    const sunKey = dateKeyInSantaFe(sunEnd);

    return state.events.filter(ev => {
      if (savedOnly && !state.savedIds.has(ev.id)) return false;
      if (openingsOnly) {
        const isSpecial =
          ev.featuredInScenest ||
          ev.categories.includes('Opening / Reception') ||
          ev.categories.includes('Market / Pop-Up') ||
          ev.categories.includes('Talk / Tour') ||
          ev.categories.includes('Workshop');
        if (!isSpecial) return false;
      }
      if (venue !== 'all' && ev.venue !== venue) return false;
      if (neighborhood !== 'all' && ev.neighborhood !== neighborhood) return false;
      if (category !== 'all' && !(ev.categories || []).includes(category)) return false;
      if (source !== 'all' && !(ev.sources || []).includes(source)) return false;

      if (date === 'custom' && (state.filters.customStart || state.filters.customEnd)) {
        const startBound = state.filters.customStart || '0000-01-01';
        const endBound = state.filters.customEnd || '9999-12-31';
        if (ev.isOngoing && ev.runStartDate && ev.runEndDate) {
          const runStart = dateKeyInSantaFe(ev.runStartDate);
          const runEnd = dateKeyInSantaFe(ev.runEndDate);
          if (endBound < runStart || startBound > runEnd) return false;
        } else {
          const evKey = dateKeyInSantaFe(ev.startDate);
          if (evKey < startBound || evKey > endBound) return false;
        }
      } else if (date !== 'all') {
        const evKey = dateKeyInSantaFe(ev.startDate);
        if (ev.isOngoing && ev.runStartDate && ev.runEndDate) {
          const runStart = dateKeyInSantaFe(ev.runStartDate);
          const runEnd = dateKeyInSantaFe(ev.runEndDate);
          if (date === 'today' && (todayKey < runStart || todayKey > runEnd)) return false;
          if (date === 'week' && (weekEndKey < runStart || todayKey > runEnd)) return false;
          if (date === 'weekend' && (sunKey < runStart || friKey > runEnd)) return false;
          if (date === 'month' && (runEnd < `${monthPrefix}-01` || runStart > `${monthPrefix}-31`)) return false;
        } else {
          if (date === 'today' && evKey !== todayKey) return false;
          if (date === 'week' && (evKey < todayKey || evKey > weekEndKey)) return false;
          if (date === 'weekend' && (evKey < friKey || evKey > sunKey)) return false;
          if (date === 'month' && !evKey.startsWith(monthPrefix)) return false;
        }
      }

      if (q) {
        const hay = [
          ev.title,
          ev.venue,
          ev.address,
          ev.description,
          ev.scenestWriteup,
          ...(ev.categories || []),
          ...(ev.sources || [])
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }

  function hasActiveFilters() {
    const f = state.filters;
    return (
      Boolean(f.search.trim()) ||
      f.venue !== 'all' ||
      f.neighborhood !== 'all' ||
      f.date !== 'all' ||
      f.category !== 'all' ||
      f.source !== 'all' ||
      f.openingsOnly ||
      f.savedOnly
    );
  }

  // ==================== EVENT CARD & LIST / MONTH RENDERING ====================
  function renderEventCard(ev) {
    const isSaved = state.savedIds.has(ev.id);
    // Lock every card row to the same horizontal title baseline: max 2 badges, "Free" lives in metadata line
    const badges = [];
    if (ev.featuredInScenest) {
      badges.push(`<span class="badge badge-scenest">Scenest Pick</span>`);
    } else if (ev.categories.includes('Opening / Reception')) {
      badges.push(`<span class="badge badge-opening">Opening</span>`);
    }
    for (const c of ev.categories) {
      if (badges.length >= 2) break;
      if (c === 'Opening / Reception') continue;
      badges.push(`<span class="badge badge-cat">${escapeHtml(c)}</span>`);
    }

    const shortDesc = stripMarkdown(ev.scenestWriteup || ev.description || '');
    const primaryUrl = ev.listingUrl || ev.ticketUrl;
    const priceSuffix = ev.isFree ? ` · <span class="event-price-inline">Free</span>` : '';
    const areaLine = ev.neighborhood ? `<span class="event-neighborhood">${escapeHtml(ev.neighborhood)}</span> · ` : '';

    return `
      <article class="event-card ${ev.featuredInScenest ? 'is-scenest' : ''}" data-event-id="${escapeHtml(ev.id)}">
        ${
          ev.imageUrl
            ? `<div class="event-thumb"><img src="${escapeHtml(ev.imageUrl)}" alt="${escapeHtml(ev.title)}" loading="lazy"></div>`
            : ''
        }
        <div class="event-body">
          <div class="event-badges">${badges.join('')}</div>
          <h3 class="event-title">${escapeHtml(ev.title)}</h3>
          <p class="event-meta">
            ${venueHtml(ev.venue, ev.venueUrl)}${ev.address ? ` · ${addressMapHtml(ev.venue, ev.address)}` : ''}<br>
            ${areaLine}${escapeHtml(formatTime(ev))}${priceSuffix}
          </p>
          ${shortDesc ? `<p class="event-desc">${escapeHtml(shortDesc)}</p>` : ''}
          <div class="event-footer">
            <div class="source-chips">
              ${(ev.sources || []).slice(0, 2).map(s => `<span class="source-chip">${escapeHtml(s.replace('Santa Fe ', 'SF ').replace('Southwest ', 'SW '))}</span>`).join('')}
            </div>
            <div class="icon-actions">
              ${primaryUrl ? `<a class="icon-btn icon-btn-link" href="${escapeHtml(primaryUrl)}" target="_blank" rel="noopener noreferrer" title="Open event page" aria-label="Open event page">${externalIconSvg()}</a>` : ''}
              ${calendarDropdownHtml('event', ev.id, false)}
              <button class="icon-btn btn-share-item" data-share-type="event" data-share-id="${escapeHtml(ev.id)}" title="Share" aria-label="Share" type="button">${shareIconSvg()}</button>
              <button class="icon-btn btn-save-item ${isSaved ? 'saved' : ''}" data-save-id="${escapeHtml(ev.id)}" title="Save" aria-label="Save" type="button">${heartIconSvg(isSaved)}</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function updateMobileFilterBadge() {
    const f = state.filters;
    let count = 0;
    if (f.venue !== 'all') count++;
    if (f.neighborhood !== 'all') count++;
    if (f.date !== 'all') count++;
    if (f.category !== 'all') count++;
    if (f.source !== 'all') count++;
    const badge = document.getElementById('active-filter-badge');
    const toggleBtn = document.getElementById('btn-mobile-filters');
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }
    if (toggleBtn) {
      toggleBtn.classList.toggle('has-active-filters', count > 0);
    }
  }

  function renderEvents() {
    const container = document.getElementById('events-container');
    const countEl = document.getElementById('results-count');
    const resetBtn = document.getElementById('btn-reset-filters');
    updateMobileFilterBadge();
    if (!container) return;

    const filtered = getFilteredEvents();
    const datedEvents = filtered.filter(ev => !ev.isOngoing);
    const ongoingEvents = filtered.filter(ev => ev.isOngoing);

    // Update scope tab counts dynamically to match current filters
    const countAllEl = document.getElementById('scope-count-all');
    const countEvEl = document.getElementById('scope-count-events');
    const countOvEl = document.getElementById('scope-count-onview');
    if (countAllEl) countAllEl.textContent = String(filtered.length);
    if (countEvEl) countEvEl.textContent = String(datedEvents.length);
    if (countOvEl) countOvEl.textContent = String(ongoingEvents.length);

    const datedCount = datedEvents.length;
    const ongoingCount = ongoingEvents.length;
    if (countEl) {
      if (state.calendarScope === 'onview') {
        countEl.textContent = `Showing ${ongoingCount} unique exhibition${ongoingCount === 1 ? '' : 's'} on view`;
      } else if (state.calendarScope === 'all') {
        countEl.textContent = `Showing ${datedCount} dated event${datedCount === 1 ? '' : 's'} & ${ongoingCount} exhibition${ongoingCount === 1 ? '' : 's'} on view`;
      } else {
        countEl.textContent = `Showing ${datedCount} dated event${datedCount === 1 ? '' : 's'} & opening${datedCount === 1 ? '' : 's'}`;
      }
    }
    if (resetBtn) {
      resetBtn.style.display = hasActiveFilters() ? 'inline-block' : 'none';
    }

    if (state.calendarMode === 'month') {
      renderMonthView(container, filtered);
      return;
    }

    const showDated = state.calendarScope !== 'onview';
    const showOngoing = state.calendarScope === 'onview' || state.calendarScope === 'all';

    if ((showDated ? datedEvents.length : 0) + (showOngoing ? ongoingEvents.length : 0) === 0) {
      container.innerHTML = `<div class="empty-state">No Santa Fe art events match those filters. Try resetting your filters above.</div>`;
      return;
    }

    let html = '';

    if (showDated && datedEvents.length > 0) {
      const visibleDated = datedEvents.slice(0, state.eventsVisibleLimit);
      const remainingDated = datedEvents.length - visibleDated.length;
      const groups = new Map();
      for (const ev of visibleDated) {
        const key = dateKeyInSantaFe(ev.startDate);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(ev);
      }

      html += Array.from(groups.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([dayKey, items]) => `
          <div class="day-group">
            <h3 class="day-heading">
              <span>${escapeHtml(formatDayHeading(dayKey))}</span>
              <span class="day-count">${items.length} event${items.length === 1 ? '' : 's'}</span>
            </h3>
            <div class="events-list">${items.map(renderEventCard).join('')}</div>
          </div>
        `)
        .join('');

      if (remainingDated > 0) {
        html += `<div class="ongoing-show-more" style="margin-bottom: 12px;"><button class="btn-outline" id="btn-load-more-events" type="button">Load more events (${remainingDated} remaining)</button></div>`;
      }
    }

    if (showOngoing && ongoingEvents.length > 0) {
      const sortedOngoing = [...ongoingEvents].sort((a, b) => {
        if (Boolean(a.featuredInScenest) !== Boolean(b.featuredInScenest)) {
          return a.featuredInScenest ? -1 : 1;
        }
        return a.title.localeCompare(b.title);
      });

      html += `
        <div class="day-group" id="ongoing-section">
          <h3 class="day-heading">
            <span>On View · Exhibitions &amp; Museum Shows</span>
            <span class="day-count">${sortedOngoing.length} unique show${sortedOngoing.length === 1 ? '' : 's'}</span>
          </h3>
          <div class="events-list">${sortedOngoing.map(renderEventCard).join('')}</div>
        </div>
      `;
    }

    container.innerHTML = html;
  }

  function renderMonthView(container, filtered) {
    if (!state.monthYear) initMonthState();
    const { year, month } = state.monthYear;
    const todayKey = dateKeyInSantaFe(new Date());

    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const monthTitle = firstDay.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    const eventsByDay = new Map();
    const dated = filtered.filter(ev => !ev.isOngoing);
    const ongoing = filtered.filter(ev => ev.isOngoing);

    for (const ev of dated) {
      const key = dateKeyInSantaFe(ev.startDate);
      if (!eventsByDay.has(key)) eventsByDay.set(key, []);
      eventsByDay.get(key).push(ev);
    }

    const pad = n => String(n).padStart(2, '0');
    const cells = [];

    for (let i = 0; i < startWeekday; i++) {
      cells.push(`<div class="cal-day is-outside"></div>`);
    }

    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${year}-${pad(month + 1)}-${pad(day)}`;
      const items = eventsByDay.get(key) || [];
      const isToday = key === todayKey;
      const isSelected = key === state.selectedDateKey;

      const sorted = [...items].sort((a, b) => {
        if (Boolean(a.featuredInScenest) !== Boolean(b.featuredInScenest)) return a.featuredInScenest ? -1 : 1;
        const ao = a.categories.includes('Opening / Reception') ? 1 : 0;
        const bo = b.categories.includes('Opening / Reception') ? 1 : 0;
        return bo - ao;
      });

      const chipsHtml = sorted.slice(0, 3).map(ev => {
        const cls = ev.featuredInScenest
          ? 'is-scenest'
          : ev.categories.includes('Opening / Reception')
            ? 'is-opening'
            : '';
        return `<div class="cal-chip ${cls}" title="${escapeHtml(ev.title)}">${escapeHtml(ev.title)}</div>`;
      }).join('');

      const dotsHtml = sorted.slice(0, 4).map(ev => {
        const color = ev.featuredInScenest
          ? 'var(--ochre)'
          : ev.categories.includes('Opening / Reception')
            ? 'var(--slate-navy)'
            : 'var(--sage-teal)';
        return `<span style="width:6px;height:6px;border-radius:50%;background:${color};display:inline-block;"></span>`;
      }).join('');

      const moreHtml = sorted.length > 3 ? `<div class="cal-more">+${sorted.length - 3} more</div>` : '';

      cells.push(`
        <button class="cal-day ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}" data-cal-day="${key}" type="button">
          <span class="cal-day-num">${day}</span>
          ${chipsHtml}
          <div class="cal-mobile-dots" style="display:none;">${dotsHtml}</div>
          ${moreHtml}
        </button>
      `);
    }

    const totalCells = startWeekday + daysInMonth;
    const trailing = (7 - (totalCells % 7)) % 7;
    for (let i = 0; i < trailing; i++) {
      cells.push(`<div class="cal-day is-outside"></div>`);
    }

    const selectedKey = state.selectedDateKey || todayKey;
    const selectedItems = eventsByDay.get(selectedKey) || [];

    const selectedHtml = selectedItems.length > 0
      ? `<div class="day-group">
           <h3 class="day-heading">
             <span>${escapeHtml(formatDayHeading(selectedKey))}</span>
             <span class="day-count">${selectedItems.length} event${selectedItems.length === 1 ? '' : 's'}</span>
           </h3>
           <div class="events-list">${selectedItems.map(renderEventCard).join('')}</div>
         </div>`
      : `<div class="empty-state">No dated openings or special events on ${escapeHtml(formatDayHeading(selectedKey))}. ${ongoing.length} ongoing exhibition${ongoing.length === 1 ? '' : 's'} remain on view — switch to <strong>List</strong> view to browse all of them.</div>`;

    container.innerHTML = `
      <div class="month-cal">
        <div class="month-cal-header">
          <h3 class="month-cal-title">${escapeHtml(monthTitle)}</h3>
          <div class="month-cal-nav">
            <button class="carousel-btn" id="cal-prev-month" aria-label="Previous month" type="button">&larr;</button>
            <button class="btn-outline" id="cal-today-btn" type="button">Today</button>
            <button class="carousel-btn" id="cal-next-month" aria-label="Next month" type="button">&rarr;</button>
          </div>
        </div>
        <div class="month-cal-weekdays">
          <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
        </div>
        <div class="month-cal-grid">${cells.join('')}</div>
        <div class="month-cal-legend">
          <span><span class="legend-dot" style="background:var(--ochre)"></span>Featured in The Scenest</span>
          <span><span class="legend-dot" style="background:var(--slate-navy)"></span>Opening / Reception</span>
          <span><span class="legend-dot" style="background:#edf1f4;border:1px solid var(--border-strong)"></span>Talk / Market / Workshop</span>
        </div>
      </div>
      ${selectedHtml}
    `;
  }

  // ==================== NEWSLETTER ARCHIVE ====================
  function renderArchive() {
    const selector = document.getElementById('archive-selector');
    const reader = document.getElementById('archive-reader');
    if (!reader) return;

    if (!state.editions.length) {
      reader.innerHTML = `<div class="empty-state">No newsletter editions archived yet.</div>`;
      return;
    }

    if (selector) {
      selector.innerHTML = state.editions
        .map(ed => {
          const active = ed.slug === state.activeEditionSlug ? 'active' : '';
          const label = ed.number > 0 ? `No. ${ed.number}` : 'Special';
          const dateLabel = ed.shortDateLabel && ed.shortDateLabel !== 'No. 0' ? ed.shortDateLabel : ed.dateRangeLabel;
          return `<button class="pill ${active}" data-edition-slug="${escapeHtml(ed.slug)}">${label} · ${escapeHtml(dateLabel)}</button>`;
        })
        .join('');
    }

    const edition = state.editions.find(e => e.slug === state.activeEditionSlug) || state.editions[0];
    const hasReadableContent = Boolean(
      (edition.featuredPicks && edition.featuredPicks.length > 0) ||
      (edition.introEssay && edition.introEssay.length > 0) ||
      (edition.guides && edition.guides.length > 0)
    );
    const hasPanels = Boolean(edition.graphicPanels && edition.graphicPanels.length > 0);
    const showingPanels = hasPanels && (!hasReadableContent || state.archiveViewMode === 'panels');

    const modeToggleHtml =
      hasReadableContent && hasPanels
        ? `
          <div class="archive-mode-toggle" role="group" aria-label="Issue display format">
            <button class="pill ${!showingPanels ? 'active' : ''}" data-archive-mode="readable" type="button">Readable View</button>
            <button class="pill ${showingPanels ? 'active' : ''}" data-archive-mode="panels" type="button">Original Issue</button>
          </div>
        `
        : '';

    const originalLinkHtml = edition.sourceCampaignUrl
      ? `<a class="btn-outline" href="${escapeHtml(edition.sourceCampaignUrl)}" target="_blank" rel="noopener noreferrer">Open in Constant Contact &nearr;</a>`
      : '';

    if (showingPanels) {
      const panelsHtml = edition.graphicPanels
        .map((panel, i) => {
          const imgTag = `<img src="${escapeHtml(panel.imageUrl)}" alt="${escapeHtml(panel.alt || `Issue No. ${edition.number} panel ${i + 1}`)}" loading="lazy">`;
          return panel.linkUrl
            ? `<a class="archive-panel-link" href="${escapeHtml(panel.linkUrl)}" target="_blank" rel="noopener noreferrer">${imgTag}</a>`
            : imgTag;
        })
        .join('');

      reader.innerHTML = `
        <header class="edition-header">
          <p class="edition-kicker">The Scenest · ${edition.number > 0 ? `Issue No. ${edition.number}` : 'Special Edition'} · ${escapeHtml(edition.dateRangeLabel)}</p>
          <h3 class="edition-subject">${escapeHtml(edition.subject)}</h3>
          <div class="archive-header-actions">${modeToggleHtml}${originalLinkHtml}</div>
        </header>
        <div class="archive-panels-stack">${panelsHtml}</div>
        ${edition.publisherFooter ? `<p style="text-align:center; font-size:12px; color:var(--ink-muted); margin-top:32px; padding-top:16px; border-top:1px solid var(--border);">${escapeHtml(edition.publisherFooter)}</p>` : ''}
      `;
      return;
    }

    const epigraphHtml = edition.epigraph
      ? `
        <blockquote class="edition-epigraph">
          ${edition.epigraph.lines.map(l => escapeHtml(l)).join('<br>')}
          <cite>— ${escapeHtml(edition.epigraph.attribution)}</cite>
        </blockquote>
      `
      : '';

    const essayHtml = (edition.introEssay || []).map(p => `<p>${escapeHtml(p)}</p>`).join('');

    const picksHtml = (edition.featuredPicks || [])
      .map((pick, idx) => `
        <section class="edition-pick">
          ${ribbonHtml(pick.ribbonLeft, pick.ribbonRight, idx)}
          <h3 class="featured-card-title" style="-webkit-line-clamp:unset;">${escapeHtml(pick.title)}</h3>
          <p class="featured-card-date">${escapeHtml(pick.displayDate)}${pick.address ? ` · ${escapeHtml(pick.address)}` : ''}</p>
          ${pick.imageUrl ? `<img src="${escapeHtml(pick.imageUrl)}" alt="${escapeHtml(pick.title)}" loading="lazy">` : ''}
          <div class="edition-pick-body">
            ${(pick.writeup || []).map(p => `<p>${escapeHtml(p)}</p>`).join('')}
            ${pick.pullQuote ? `<blockquote class="featured-pull-quote">“${escapeHtml(pick.pullQuote)}”</blockquote>` : ''}
            ${pick.listingUrl ? `<p><a class="btn-outline" href="${escapeHtml(pick.listingUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(pick.sourceNote || 'Event Link')} &nearr;</a></p>` : ''}
          </div>
        </section>
      `)
      .join('');

    const guidesHtml = (edition.guides || [])
      .map(g => `
        <section class="guide-section">
          <div class="guide-header">${ribbonHtml(g.ribbonLeft, g.ribbonRight, 1)}</div>
          <div class="guide-grid">
            ${g.items
              .map(item => `
                <div class="guide-item">
                  <h4>${escapeHtml(item.title)}</h4>
                  <p>${escapeHtml(item.description)}</p>
                  <p class="guide-meta"><strong>${escapeHtml(item.venue)}</strong>${item.address ? ` · ${escapeHtml(item.address)}` : ''}<br>${escapeHtml(item.displayDate)}</p>
                </div>
              `)
              .join('')}
          </div>
        </section>
      `)
      .join('');

    reader.innerHTML = `
      <header class="edition-header">
        <p class="edition-kicker">The Scenest · ${edition.number > 0 ? `Issue No. ${edition.number}` : 'Special Edition'} · ${escapeHtml(edition.dateRangeLabel)}</p>
        <h3 class="edition-subject">${escapeHtml(edition.subject)}</h3>
        ${
          edition.leadArtist
            ? `<p class="edition-dateline">Cover Artwork: ${escapeHtml(edition.leadArtist)}${edition.leadArtworkTitle ? ` — <em>${escapeHtml(edition.leadArtworkTitle)}</em>` : ''}</p>`
            : ''
        }
        ${modeToggleHtml || originalLinkHtml ? `<div class="archive-header-actions">${modeToggleHtml}${originalLinkHtml}</div>` : ''}
      </header>
      ${epigraphHtml}
      <div class="edition-essay">${essayHtml}</div>
      ${picksHtml}
      ${guidesHtml}
      ${edition.publisherFooter ? `<p style="text-align:center; font-size:12px; color:var(--ink-muted); margin-top:42px; padding-top:20px; border-top:1px solid var(--border);">${escapeHtml(edition.publisherFooter)}</p>` : ''}
    `;
  }

  // ==================== SLIDE-OVER DETAIL DRAWER ====================
  function openDrawer(eyebrowText, contentHtml, deepHash, triggerEl) {
    const drawer = document.getElementById('detail-drawer');
    const backdrop = document.getElementById('detail-backdrop');
    const eyebrow = document.getElementById('drawer-eyebrow');
    const body = document.getElementById('drawer-body');
    if (!drawer || !backdrop || !body) return;

    if (triggerEl && drawer.hidden) {
      state.lastTriggerEl = triggerEl;
    }

    if (eyebrow) eyebrow.textContent = eyebrowText;
    body.innerHTML = contentHtml;
    body.scrollTop = 0;

    // Ensure calendar tab is shown when opening deep links
    if (state.activeView !== 'calendar') {
      state.activeView = 'calendar';
      document.querySelectorAll('.nav-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === 'calendar');
      });
      document.getElementById('view-calendar')?.classList.add('active');
      document.getElementById('view-archive')?.classList.remove('active');
    }

    const wasHidden = drawer.hidden;
    drawer.hidden = false;
    backdrop.hidden = false;
    drawer.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    // Reset scroll position AFTER unhiding so mobile Safari/Chrome always start at the top
    body.scrollTop = 0;

    if (wasHidden) {
      requestAnimationFrame(() => {
        body.scrollTop = 0;
        drawer.classList.add('is-open');
        backdrop.classList.add('is-open');
      });
    } else {
      drawer.classList.add('is-open');
      backdrop.classList.add('is-open');
    }

    if (deepHash) {
      state.activeDrawerHash = deepHash;
      if (window.location.hash !== deepHash) {
        window.history.replaceState(null, '', deepHash);
      }
    }

    // Accessible focus movement
    const closeBtn = document.getElementById('drawer-close');
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function openFeaturedDrawer(pick, edition, index = 0, triggerEl = null) {
    if (!pick || !edition) return;
    const isSaved = state.savedIds.has(pick.id);

    const html = `
      <div style="margin-bottom:18px;">
        <span class="featured-badge" style="margin-bottom:10px;">Featured in The Scenest · Issue No. ${edition.number}</span>
        <div style="margin-bottom:10px;">${ribbonHtml(pick.ribbonLeft, pick.ribbonRight, index)}</div>
        <h2 id="drawer-title" style="margin:6px 0 8px; font-family:var(--font-display); font-size:clamp(20px, 2.6vw, 25px); color:var(--slate-navy); line-height:1.25;">${escapeHtml(pick.title)}</h2>
        <p style="margin:0; font-size:14px; color:var(--ink-muted); line-height:1.55;">
          ${venueHtml(pick.venue, pick.listingUrl)}${pick.address ? ` · ${addressMapHtml(pick.venue, pick.address)}` : ` · ${addressMapHtml(pick.venue, '')}`}<br>
          ${escapeHtml(pick.displayDate)}
        </p>
      </div>
      ${pick.imageUrl ? `<img class="modal-img" src="${escapeHtml(pick.imageUrl)}" alt="${escapeHtml(pick.title)}">` : ''}
      <div class="modal-rich-desc" style="font-size:15.5px; line-height:1.72;">
        ${(pick.writeup || []).map(p => `<p>${formatInlineMarkdown(escapeHtml(p))}</p>`).join('')}
        ${pick.pullQuote ? `<blockquote class="featured-pull-quote">“${escapeHtml(pick.pullQuote)}”</blockquote>` : ''}
      </div>
      <div class="modal-actions drawer-icon-bar">
        ${pick.listingUrl ? `<a class="btn-primary" href="${escapeHtml(pick.listingUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(pick.sourceNote || 'Event Page')} ${externalIconSvg()}</a>` : ''}
        ${pick.startDate ? calendarDropdownHtml('pick', pick.id, false) : ''}
        <button class="icon-btn btn-share-item" data-share-type="pick" data-share-id="${escapeHtml(pick.id)}" title="Share" aria-label="Share" type="button">${shareIconSvg()}</button>
        <button class="icon-btn ${isSaved ? 'saved' : ''}" id="drawer-save-btn" title="${isSaved ? 'Saved' : 'Save'}" aria-label="Save" type="button">${heartIconSvg(isSaved)}</button>
        <button class="btn-outline drawer-issue-btn" data-open-edition="${escapeHtml(edition.slug)}" type="button" style="margin-left:auto;">No. ${edition.number} &rarr;</button>
      </div>
    `;

    openDrawer(
      `Featured in The Scenest · No. ${edition.number}`,
      html,
      `#featured/${encodeURIComponent(pick.id)}`,
      triggerEl
    );

    document.getElementById('drawer-save-btn')?.addEventListener('click', e => {
      const btn = e.currentTarget;
      const nowSaved = !state.savedIds.has(pick.id);
      if (nowSaved) state.savedIds.add(pick.id);
      else state.savedIds.delete(pick.id);
      btn.classList.toggle('saved', nowSaved);
      btn.innerHTML = heartIconSvg(nowSaved);
      btn.title = nowSaved ? 'Saved' : 'Save';
      persistSavedIds();
      renderFeaturedSection();
      renderEvents();
    });
  }

  function openGuideDrawer(item, guide, edition, triggerEl = null) {
    if (!item || !guide || !edition) return;
    const isSaved = state.savedIds.has(item.id);
    const html = `
      <div style="margin-bottom:16px;">
        <span class="featured-badge" style="margin-bottom:10px;">${escapeHtml(guide.ribbonLeft)} ${guide.ribbonRight ? `· ${escapeHtml(guide.ribbonRight)}` : ''}</span>
        <h2 id="drawer-title" style="margin:4px 0 8px; font-family:var(--font-display); font-size:22px; color:var(--slate-navy); line-height:1.25;">${escapeHtml(item.title)}</h2>
        <p style="margin:0; font-size:14px; color:var(--ink-muted); line-height:1.55;">
          <strong>${escapeHtml(item.venue)}</strong>${item.address ? ` · ${addressMapHtml(item.venue, item.address)}` : ` · ${addressMapHtml(item.venue, '')}`}<br>
          ${escapeHtml(item.displayDate)}
        </p>
      </div>
      <div class="modal-rich-desc" style="font-size:15px;">${formatRichText(item.description)}</div>
      <div class="modal-actions drawer-icon-bar">
        ${item.listingUrl ? `<a class="btn-primary" href="${escapeHtml(item.listingUrl)}" target="_blank" rel="noopener noreferrer">Event Page ${externalIconSvg()}</a>` : ''}
        <button class="icon-btn btn-share-item" data-share-type="guide" data-share-id="${escapeHtml(item.id)}" title="Share" aria-label="Share" type="button">${shareIconSvg()}</button>
        <button class="icon-btn ${isSaved ? 'saved' : ''}" id="drawer-save-btn" title="${isSaved ? 'Saved' : 'Save'}" aria-label="Save" type="button">${heartIconSvg(isSaved)}</button>
        <button class="btn-outline drawer-issue-btn" data-open-edition="${escapeHtml(edition.slug)}" type="button" style="margin-left:auto;">No. ${edition.number} &rarr;</button>
      </div>
    `;

    openDrawer(
      `${guide.ribbonLeft} · No. ${edition.number}`,
      html,
      `#guide/${encodeURIComponent(item.id)}`,
      triggerEl
    );

    document.getElementById('drawer-save-btn')?.addEventListener('click', e => {
      const btn = e.currentTarget;
      const nowSaved = !state.savedIds.has(item.id);
      if (nowSaved) state.savedIds.add(item.id);
      else state.savedIds.delete(item.id);
      btn.classList.toggle('saved', nowSaved);
      btn.innerHTML = heartIconSvg(nowSaved);
      persistSavedIds();
      renderFeaturedSection();
    });
  }

  function openEventDrawer(ev, triggerEl = null) {
    if (!ev) return;
    const isSaved = state.savedIds.has(ev.id);
    const primaryUrl = ev.ticketUrl || ev.listingUrl;
    const sourcesHtml = (ev.sourceLinks || [])
      .filter(l => l.url)
      .map(l => {
        if (l.url.startsWith('#archive/')) {
          return `<button data-open-edition="${escapeHtml(l.url.replace('#archive/', ''))}" type="button">${escapeHtml(l.source)}</button>`;
        }
        return `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.source)} &nearr;</a>`;
      })
      .join('');

    const html = `
      ${ev.imageUrl ? `<img class="modal-img" src="${escapeHtml(ev.imageUrl)}" alt="${escapeHtml(ev.title)}">` : ''}
      <div class="event-badges" style="margin-bottom:10px;">
        ${ev.featuredInScenest ? `<span class="badge badge-scenest">Featured in The Scenest · No. ${ev.scenestEditionNumber}</span>` : ''}
        ${(ev.categories || []).map(c => `<span class="badge ${c === 'Opening / Reception' ? 'badge-opening' : 'badge-cat'}">${escapeHtml(c)}</span>`).join('')}
        ${ev.priceText ? `<span class="badge badge-free">${escapeHtml(ev.priceText)}</span>` : ''}
      </div>
      <h2 id="drawer-title" style="margin:6px 0 8px; font-family:var(--font-display); font-size:clamp(20px, 2.5vw, 24px); color:var(--ink-strong); line-height:1.25;">${escapeHtml(ev.title)}</h2>
      <p style="margin:0 0 16px; font-size:14px; color:var(--ink-muted); line-height:1.6;">
        ${venueHtml(ev.venue, ev.venueUrl)}${ev.address ? ` · ${addressMapHtml(ev.venue, ev.address)}` : ` · ${addressMapHtml(ev.venue, '')}`}<br>
        ${escapeHtml(formatFullDateTime(ev))}
      </p>
      ${
        ev.scenestWriteup
          ? `<div class="modal-scenest-box">
              <h4>Featured in The Scenest · No. ${ev.scenestEditionNumber}</h4>
              ${formatRichText(ev.scenestWriteup)}
              ${ev.scenestQuote ? `<p style="margin:8px 0 0; font-family:var(--font-display); font-size:12.5px; text-transform:uppercase; color:var(--slate-navy);">“${escapeHtml(ev.scenestQuote)}”</p>` : ''}
            </div>`
          : ''
      }
      ${ev.description ? `<div class="modal-rich-desc">${formatRichText(ev.description)}</div>` : ''}
      <div class="modal-actions drawer-icon-bar">
        ${primaryUrl ? `<a class="btn-primary" href="${escapeHtml(primaryUrl)}" target="_blank" rel="noopener noreferrer">${ev.ticketUrl ? 'Tickets' : 'Event Page'} ${externalIconSvg()}</a>` : ''}
        ${calendarDropdownHtml('event', ev.id, false)}
        <button class="icon-btn btn-share-item" data-share-type="event" data-share-id="${escapeHtml(ev.id)}" title="Share" aria-label="Share" type="button">${shareIconSvg()}</button>
        <button class="icon-btn ${isSaved ? 'saved' : ''}" id="drawer-save-btn" title="${isSaved ? 'Saved' : 'Save'}" aria-label="Save" type="button">${heartIconSvg(isSaved)}</button>
      </div>
      ${sourcesHtml ? `<div class="modal-sources-row"><span>Listed on:</span>${sourcesHtml}</div>` : ''}
    `;

    openDrawer(
      ev.featuredInScenest ? `Featured Event · ${ev.venue}` : `Event Details · ${ev.venue}`,
      html,
      `#event/${encodeURIComponent(ev.id)}`,
      triggerEl
    );

    document.getElementById('drawer-save-btn')?.addEventListener('click', e => {
      const btn = e.currentTarget;
      const nowSaved = !state.savedIds.has(ev.id);
      if (nowSaved) state.savedIds.add(ev.id);
      else state.savedIds.delete(ev.id);
      btn.classList.toggle('saved', nowSaved);
      btn.innerHTML = heartIconSvg(nowSaved);
      btn.title = nowSaved ? 'Saved' : 'Save';
      persistSavedIds();
      renderEvents();
      renderFeaturedSection();
    });
  }

  function closeDrawer(updateHash = true) {
    closeAllCalMenus();
    const drawer = document.getElementById('detail-drawer');
    const backdrop = document.getElementById('detail-backdrop');
    if (!drawer || drawer.hidden) return;

    drawer.classList.remove('is-open');
    backdrop?.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';

    setTimeout(() => {
      if (!drawer.classList.contains('is-open')) {
        const body = document.getElementById('drawer-body');
        if (body) body.scrollTop = 0;
        drawer.hidden = true;
        if (backdrop) backdrop.hidden = true;
      }
    }, 240);

    if (updateHash && state.activeDrawerHash && window.location.hash === state.activeDrawerHash) {
      window.history.replaceState(null, '', '#calendar');
    }
    state.activeDrawerHash = null;

    if (state.lastTriggerEl && typeof state.lastTriggerEl.focus === 'function') {
      state.lastTriggerEl.focus({ preventScroll: true });
      state.lastTriggerEl = null;
    }
  }

  // ==================== VIEW SWITCHING ====================
  function switchView(view, editionSlug) {
    state.activeView = view;
    if (editionSlug) state.activeEditionSlug = editionSlug;

    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    document.getElementById('view-calendar')?.classList.toggle('active', view === 'calendar');
    document.getElementById('view-archive')?.classList.toggle('active', view === 'archive');

    document.getElementById('jump-bar')?.toggleAttribute('hidden', view === 'archive');
    if (view === 'archive') {
      renderArchive();
      window.location.hash = state.activeEditionSlug ? `#archive/${state.activeEditionSlug}` : '#archive';
    } else {
      window.location.hash = '#calendar';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function applyHashRoute() {
    const rawHash = window.location.hash || '';
    // Strip trailing share-sheet text appended after a space / %20, query params, or trailing slashes
    const hash = rawHash
      .replace(/(?:%20|\s).*$/, '')
      .replace(/\?.*$/, '')
      .replace(/\/+$/, '');
    if (hash.startsWith('#archive')) {
      closeDrawer(false);
      const slug = hash.split('/')[1] || state.editions[0]?.slug;
      state.activeView = 'archive';
      if (slug) state.activeEditionSlug = slug;
      document.querySelectorAll('.nav-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === 'archive');
      });
      document.getElementById('view-calendar')?.classList.remove('active');
      document.getElementById('view-archive')?.classList.add('active');
      document.getElementById('jump-bar')?.setAttribute('hidden', '');
      renderArchive();
      return;
    }

    if (hash.startsWith('#event/')) {
      const id = decodeURIComponent(hash.slice('#event/'.length));
      const ev = state.events.find(e => e.id === id);
      if (ev) {
        document.getElementById('jump-bar')?.removeAttribute('hidden');
        openEventDrawer(ev);
        const card = document.querySelector(`[data-event-id="${CSS.escape(ev.id)}"]`);
        if (card) card.scrollIntoView({ block: 'center' });
      }
      return;
    }

    if (hash.startsWith('#featured/')) {
      const id = decodeURIComponent(hash.slice('#featured/'.length));
      for (const ed of state.editions) {
        const idx = (ed.featuredPicks || []).findIndex(p => p.id === id);
        if (idx >= 0) {
          document.getElementById('jump-bar')?.removeAttribute('hidden');
          openFeaturedDrawer(ed.featuredPicks[idx], ed, idx);
          const card = document.querySelector(`[data-pick-id="${CSS.escape(id)}"]`);
          if (card) card.scrollIntoView({ block: 'center' });
          return;
        }
      }
      return;
    }

    if (hash.startsWith('#guide/')) {
      const id = decodeURIComponent(hash.slice('#guide/'.length));
      for (const ed of state.editions) {
        for (const g of ed.guides || []) {
          const item = (g.items || []).find(i => i.id === id);
          if (item) {
            document.getElementById('jump-bar')?.removeAttribute('hidden');
            openGuideDrawer(item, g, ed);
            const card = document.querySelector(`[data-guide-id="${CSS.escape(id)}"]`);
            if (card) card.scrollIntoView({ block: 'center' });
            return;
          }
        }
      }
    }
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    document.getElementById('btn-read-full-edition')?.addEventListener('click', () => {
      switchView('archive', getLatestFeaturedEdition()?.slug);
    });

    // Jump bar "Today" link switches back to Events & Openings (List view) and scrolls to calendar
    document.getElementById('jump-calendar-link')?.addEventListener('click', e => {
      e.preventDefault();
      state.calendarMode = 'list';
      state.calendarScope = 'events';
      document.querySelectorAll('.view-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === 'list'));
      document.querySelectorAll('.scope-tab').forEach(btn => {
        const active = btn.dataset.scope === 'events';
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      renderEvents();
      document.getElementById('calendar-section')?.scrollIntoView({ behavior: 'smooth' });
    });

    // Jump bar "On View" link switches straight to the On View tab and scrolls to calendar
    document.getElementById('jump-ongoing-link')?.addEventListener('click', e => {
      e.preventDefault();
      state.calendarMode = 'list';
      state.calendarScope = 'onview';
      document.querySelectorAll('.view-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === 'list'));
      document.querySelectorAll('.scope-tab').forEach(btn => {
        const active = btn.dataset.scope === 'onview';
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      renderEvents();
      document.getElementById('calendar-section')?.scrollIntoView({ behavior: 'smooth' });
    });

    // Scope tabs: Events & Openings | On View | All
    document.getElementById('scope-tabs')?.addEventListener('click', e => {
      const tab = e.target.closest('.scope-tab');
      if (!tab) return;
      state.calendarScope = tab.dataset.scope;
      document.querySelectorAll('.scope-tab').forEach(btn => {
        const active = btn.dataset.scope === state.calendarScope;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      renderEvents();
    });

    // List / Month toggle
    document.querySelectorAll('.view-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.calendarMode = btn.dataset.mode;
        document.querySelectorAll('.view-mode-btn').forEach(b => {
          b.classList.toggle('active', b.dataset.mode === state.calendarMode);
        });
        renderEvents();
      });
    });

    // Mobile filters collapse/expand toggle
    document.getElementById('btn-mobile-filters')?.addEventListener('click', e => {
      const panel = document.getElementById('controls-panel');
      if (!panel) return;
      const expanded = panel.classList.toggle('is-expanded');
      e.currentTarget.classList.toggle('active', expanded);
      e.currentTarget.setAttribute('aria-expanded', String(expanded));
    });

    document.getElementById('search-input')?.addEventListener('input', e => {
      state.filters.search = e.target.value;
      state.eventsVisibleLimit = 30;
      renderEvents();
    });

    document.getElementById('venue-filter')?.addEventListener('change', e => {
      state.filters.venue = e.target.value;
      state.eventsVisibleLimit = 30;
      renderEvents();
    });

    document.getElementById('btn-openings-only')?.addEventListener('click', e => {
      state.filters.openingsOnly = !state.filters.openingsOnly;
      e.currentTarget.classList.toggle('active', state.filters.openingsOnly);
      renderEvents();
    });

    document.getElementById('btn-saved-only')?.addEventListener('click', e => {
      state.filters.savedOnly = !state.filters.savedOnly;
      e.currentTarget.classList.toggle('active', state.filters.savedOnly);
      renderEvents();
    });

    document.getElementById('btn-reset-filters')?.addEventListener('click', () => {
      state.filters = {
        search: '',
        venue: 'all',
        neighborhood: 'all',
        date: 'all',
        customStart: null,
        customEnd: null,
        category: 'all',
        source: 'all',
        openingsOnly: false,
        savedOnly: false
      };
      const searchEl = document.getElementById('search-input');
      const venueEl = document.getElementById('venue-filter');
      const startEl = document.getElementById('date-range-start');
      const endEl = document.getElementById('date-range-end');
      const pickerBtn = document.getElementById('btn-date-picker');
      if (searchEl) searchEl.value = '';
      if (venueEl) venueEl.value = 'all';
      if (startEl) startEl.value = '';
      if (endEl) endEl.value = '';
      if (pickerBtn) {
        pickerBtn.textContent = 'Pick Dates ▾';
        pickerBtn.classList.remove('active');
      }
      document.getElementById('btn-openings-only')?.classList.remove('active');
      document.getElementById('btn-saved-only')?.classList.remove('active');
      document.querySelectorAll('#date-pills .pill[data-value], #neighborhood-pills .pill, #category-pills .pill, #source-pills .pill').forEach(p => {
        p.classList.toggle('active', p.dataset.value === 'all');
      });
      renderEvents();
    });

    // Date-range picker popover
    document.getElementById('btn-date-picker')?.addEventListener('click', e => {
      e.stopPropagation();
      const pop = document.getElementById('date-picker-popover');
      if (pop) pop.hidden = !pop.hidden;
    });
    document.getElementById('date-range-apply')?.addEventListener('click', () => {
      const startVal = document.getElementById('date-range-start')?.value || null;
      const endVal = document.getElementById('date-range-end')?.value || null;
      const pop = document.getElementById('date-picker-popover');
      const pickerBtn = document.getElementById('btn-date-picker');
      if (pop) pop.hidden = true;
      if (!startVal && !endVal) {
        state.filters.date = 'all';
        state.filters.customStart = null;
        state.filters.customEnd = null;
        if (pickerBtn) {
          pickerBtn.textContent = 'Pick Dates ▾';
          pickerBtn.classList.remove('active');
        }
      } else {
        state.filters.date = 'custom';
        state.filters.customStart = startVal;
        state.filters.customEnd = endVal;
        document.querySelectorAll('#date-pills .pill[data-value]').forEach(p => p.classList.remove('active'));
        if (pickerBtn) {
          const fmt = iso => {
            if (!iso) return 'Any';
            const [y, m, d] = iso.split('-').map(Number);
            return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
          };
          pickerBtn.textContent = `${fmt(startVal)} – ${fmt(endVal)} ▾`;
          pickerBtn.classList.add('active');
        }
      }
      renderEvents();
    });
    document.getElementById('date-range-clear')?.addEventListener('click', () => {
      const startEl = document.getElementById('date-range-start');
      const endEl = document.getElementById('date-range-end');
      const pickerBtn = document.getElementById('btn-date-picker');
      const pop = document.getElementById('date-picker-popover');
      if (startEl) startEl.value = '';
      if (endEl) endEl.value = '';
      if (pop) pop.hidden = true;
      state.filters.date = 'all';
      state.filters.customStart = null;
      state.filters.customEnd = null;
      if (pickerBtn) {
        pickerBtn.textContent = 'Pick Dates ▾';
        pickerBtn.classList.remove('active');
      }
      document.querySelectorAll('#date-pills .pill[data-value]').forEach(p => {
        p.classList.toggle('active', p.dataset.value === 'all');
      });
      renderEvents();
    });

    document.getElementById('btn-export-saved')?.addEventListener('click', () => {
      const picks = (getLatestFeaturedEdition()?.featuredPicks || [])
        .filter(p => state.savedIds.has(p.id) && p.startDate)
        .map(p => ({ ...p, description: (p.writeup || []).join('\n\n') }));
      const events = state.events.filter(e => state.savedIds.has(e.id));
      downloadIcs([...picks, ...events], 'santa-fe-art-saved.ics');
    });

    const setupPillGroup = (id, key) => {
      document.getElementById(id)?.addEventListener('click', e => {
        const pill = e.target.closest('.pill[data-value]');
        if (!pill) return;
        document.querySelectorAll(`#${id} .pill[data-value]`).forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        state.filters[key] = pill.dataset.value;
        if (key === 'date') {
          state.filters.customStart = null;
          state.filters.customEnd = null;
          const pickerBtn = document.getElementById('btn-date-picker');
          if (pickerBtn) {
            pickerBtn.textContent = 'Pick Dates ▾';
            pickerBtn.classList.remove('active');
          }
        }
        state.eventsVisibleLimit = 30;
        renderEvents();
      });
    };
    setupPillGroup('date-pills', 'date');
    setupPillGroup('neighborhood-pills', 'neighborhood');
    setupPillGroup('category-pills', 'category');
    setupPillGroup('source-pills', 'source');

    document.getElementById('archive-selector')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-edition-slug]');
      if (!btn) return;
      state.activeEditionSlug = btn.dataset.editionSlug;
      window.location.hash = `#archive/${state.activeEditionSlug}`;
      renderArchive();
    });

    document.getElementById('archive-reader')?.addEventListener('click', e => {
      const modeBtn = e.target.closest('[data-archive-mode]');
      if (!modeBtn) return;
      state.archiveViewMode = modeBtn.dataset.archiveMode;
      renderArchive();
    });

    document.body.addEventListener('click', e => {
      // Calendar dropdown trigger
      const calTrigger = e.target.closest('.btn-cal-trigger');
      if (calTrigger) {
        e.stopPropagation();
        const menu = calTrigger.parentElement?.querySelector('.cal-dropdown-menu');
        const wasHidden = menu?.hidden ?? true;
        closeAllCalMenus();
        if (menu && wasHidden) {
          menu.hidden = false;
          const parentCard = calTrigger.closest('.event-card, .featured-card');
          if (parentCard) parentCard.classList.add('has-open-menu');
        }
        return;
      }

      // Calendar dropdown option click
      const calOption = e.target.closest('.cal-dropdown-item');
      if (calOption) {
        e.stopPropagation();
        const item = findItemByTypeAndId(calOption.dataset.calType, calOption.dataset.calId);
        if (item) {
          if (calOption.dataset.calAction === 'google') {
            window.open(getGoogleCalendarUrl(item), '_blank', 'noopener,noreferrer');
          } else {
            downloadIcs([item], `${item.id}.ics`);
          }
        }
        closeAllCalMenus();
        return;
      }

      if (!e.target.closest('.cal-dropdown-wrap')) {
        closeAllCalMenus();
      }
      if (!e.target.closest('.date-picker-wrap')) {
        const pop = document.getElementById('date-picker-popover');
        if (pop) pop.hidden = true;
      }

      // Share button click
      const shareBtn = e.target.closest('.btn-share-item');
      if (shareBtn) {
        e.stopPropagation();
        const item = findItemByTypeAndId(shareBtn.dataset.shareType, shareBtn.dataset.shareId);
        shareItem(shareBtn.dataset.shareType, item);
        return;
      }

      // Month view navigation
      if (e.target.closest('#cal-prev-month')) {
        let { year, month } = state.monthYear;
        month -= 1;
        if (month < 0) { month = 11; year -= 1; }
        state.monthYear = { year, month };
        renderEvents();
        return;
      }
      if (e.target.closest('#cal-next-month')) {
        let { year, month } = state.monthYear;
        month += 1;
        if (month > 11) { month = 0; year += 1; }
        state.monthYear = { year, month };
        renderEvents();
        return;
      }
      if (e.target.closest('#cal-today-btn')) {
        initMonthState();
        renderEvents();
        return;
      }
      const calDayBtn = e.target.closest('[data-cal-day]');
      if (calDayBtn) {
        state.selectedDateKey = calDayBtn.dataset.calDay;
        renderEvents();
        return;
      }

      // Open archive edition link
      const openEditionBtn = e.target.closest('[data-open-edition]');
      if (openEditionBtn) {
        closeDrawer(false);
        switchView('archive', openEditionBtn.dataset.openEdition);
        return;
      }

      // Save heart button
      const saveBtn = e.target.closest('.btn-save-item');
      if (saveBtn) {
        e.stopPropagation();
        const id = saveBtn.dataset.saveId;
        if (state.savedIds.has(id)) {
          state.savedIds.delete(id);
        } else {
          state.savedIds.add(id);
        }
        persistSavedIds();
        renderFeaturedSection();
        renderEvents();
        return;
      }

      // Featured card / Read note click -> slide-over drawer
      const readPickBtn = e.target.closest('.btn-read-pick');
      const featuredCard = e.target.closest('.featured-card');
      if (readPickBtn || (featuredCard && !e.target.closest('a, .cal-dropdown-wrap, .btn-save-item, .btn-share-item'))) {
        const pickId = readPickBtn?.dataset.pickId || featuredCard?.dataset.pickId;
        const latest = getLatestFeaturedEdition();
        const idx = latest?.featuredPicks?.findIndex(p => p.id === pickId) ?? -1;
        if (idx >= 0) openFeaturedDrawer(latest.featuredPicks[idx], latest, idx, readPickBtn || featuredCard);
        return;
      }

      // Load more dated upcoming events in place
      if (e.target.closest('#btn-load-more-events')) {
        state.eventsVisibleLimit += 30;
        renderEvents();
        return;
      }

      // Jump from Month legend to On View tab
      if (e.target.closest('#btn-month-to-onview')) {
        state.calendarMode = 'list';
        state.calendarScope = 'onview';
        document.querySelectorAll('.view-mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === 'list'));
        document.querySelectorAll('.scope-tab').forEach(btn => {
          const active = btn.dataset.scope === 'onview';
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-selected', String(active));
        });
        renderEvents();
        return;
      }

      // Toggle compact Holiday Guide ("Show all 12 stops")
      if (e.target.closest('#btn-toggle-guides')) {
        state.guidesExpanded = !state.guidesExpanded;
        renderFeaturedSection();
        return;
      }

      // Guide card click -> slide-over drawer
      const guideCard = e.target.closest('.guide-card');
      if (guideCard && !e.target.closest('a, .btn-save-item, .btn-share-item')) {
        const gId = guideCard.dataset.guideId;
        for (const ed of state.editions) {
          for (const g of ed.guides || []) {
            const item = (g.items || []).find(i => i.id === gId);
            if (item) {
              openGuideDrawer(item, g, ed, guideCard);
              return;
            }
          }
        }
      }

      // Calendar event card click -> slide-over drawer
      const eventCard = e.target.closest('.event-card');
      if (eventCard && !e.target.closest('a, .cal-dropdown-wrap, .btn-save-item, .btn-share-item')) {
        const ev = state.events.find(x => x.id === eventCard.dataset.eventId);
        if (ev) openEventDrawer(ev, eventCard);
      }
    });

    document.getElementById('drawer-close')?.addEventListener('click', () => closeDrawer(true));
    document.getElementById('detail-backdrop')?.addEventListener('click', () => closeDrawer(true));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        closeAllCalMenus();
        const pop = document.getElementById('date-picker-popover');
        if (pop && !pop.hidden) {
          pop.hidden = true;
          return;
        }
        closeDrawer(true);
      }
    });

    window.addEventListener('hashchange', applyHashRoute);
    window.addEventListener('popstate', applyHashRoute);
  }

  bindEvents();
  loadData();
})();
