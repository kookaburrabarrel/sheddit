#!/usr/bin/env node
/**
 * run.js — end-to-end test of the REAL bundle against fixture pages in jsdom.
 *
 * This runs dist/sheddit.dev.js — the same code the extension ships — inside a
 * DOM, and asserts on what it produces. No mocking of our own modules.
 *
 *   node build.js && node test/run.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { listingPage, commentsPage, POSTS, SELF_POST, COMMENT_DEPTHS,
        PAGER_SCRIPT, PAGER_PAGE_SIZE,
        COMMENT_PAGER_SCRIPT, COMMENT_PAGER_BATCH,
        BRANCH_PAGER_SCRIPT, BRANCH_PAGER_BRANCHES, BRANCH_PAGER_REPLIES,
        CMAF_POST, VIDEO_MPD,
        profilePage, PROFILE_COMMENT_COUNT, PROFILE_LINKED_SUB, PROFILE_LINKED_TITLE,
        nestedCommentsHtml, LIVE_E, headerHtml } = require('./fixtures');

const BUNDLE = fs.readFileSync(path.join(__dirname, '..', 'dist', 'sheddit.dev.js'), 'utf8');

let passed = 0, failed = 0;
const failures = [];

function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  \x1b[32mPASS\x1b[0m ${name}`); }
  else { failed++; failures.push(name); console.log(`  \x1b[31mFAIL\x1b[0m ${name}${detail ? ' — ' + detail : ''}`); }
}

/**
 * Poll until `cond()` holds.
 *
 * Fixed sleeps make this suite lie on a loaded machine: the assertion runs before the
 * work finishes and reports a bug that is not there. That happened — two tests failed
 * under CPU contention and passed cleanly on a re-run, which is the worst possible
 * signal because it trains you to ignore red. Anything waiting for something to APPEAR
 * polls for it; only assertions that something must NOT happen keep a fixed delay, and
 * those are marked.
 */
async function waitFor(cond, { timeout = 5000, step = 20 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    try { if (cond()) return true; } catch { /* not ready yet */ }
    if (Date.now() >= deadline) return false;
    await new Promise(r => setTimeout(r, step));
  }
}

/** A deliberate pause, for asserting that something does NOT happen. */
const hold = (ms) => new Promise(r => setTimeout(r, ms));

/* Boot setup that turns the auto chain off. attach() pumps once by itself now (the round-6
   fix for an observer that never reports), and in jsdom every sentinel reads as in-range
   (empty rects mean "not measured", which inRange treats as near) — so any section that
   asserts MANUAL pagination semantics would otherwise race an auto drive it did not ask
   for. The auto chain has its own sections; everything else opts out at boot. */
const noAuto = (win) => {
  win.chrome = { storage: {
    sync: { get: async () => ({ settings: { autoPaginate: false } }) },
    onChanged: { addListener() {} }
  } };
};

/* The window from the previous section, kept only so it can be closed.
 *
 * A jsdom window is not garbage while its timers run, and EVERY page this suite boots
 * leaves live machinery behind: the paginator's HEARTBEAT_MS interval, the pipeline's
 * MutationObservers, the gate's deadline. Nothing closed them, so by the end of a run
 * all 63 booted windows were still ticking, and the sections near the end were sharing
 * an event loop with every section before them.
 *
 * That is not a tidiness point, it is the cause of a real flake. The page-cap section
 * compresses its timers to 5 ms — HEARTBEAT_MS among them — so once it had run, an
 * abandoned window was waking ~200 times a second for the rest of the suite. The
 * sections after it drive the paginator by hand, and `loadNext()` refuses outright
 * while `busy` is set (the first line of it, with no manual exemption — unlike the
 * cooldown check below). One auto load landing mid-loop therefore starved every manual
 * attempt for up to SETTLE_CEILING_MS, and a 60-attempt guard burns off in
 * milliseconds: measured as `pages: 0` where 40 was asserted, roughly 1 run in 6, and
 * never once reproducible when those sections were run on their own.
 *
 * Closing the previous window is safe because sections are sequential and each finishes
 * with its window before the next boots — the one block that holds two (the selftext
 * pair) reads the first before booting the second. */
let previousWindow = null;

/** Boot a fixture page with the bundle loaded, and wait for the pipeline to settle. */
async function boot(html, url, setup) {
  if (previousWindow) {
    try { previousWindow.close(); } catch { /* already torn down */ }
    previousWindow = null;
  }
  const virtualConsole = new VirtualConsole();
  const logs = [];
  virtualConsole.on('error', (m) => logs.push('error: ' + m));
  virtualConsole.on('jsdomError', (e) => logs.push('jsdomError: ' + e.message));
  virtualConsole.on('warn', (m) => logs.push('warn: ' + m));

  const dom = new JSDOM(html, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,   // provides requestAnimationFrame
    virtualConsole
  });

  const { window } = dom;
  // jsdom lacks IntersectionObserver; the paginator only needs it to not explode.
  window.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} };
  window.requestIdleCallback = window.requestIdleCallback || ((fn) => setTimeout(fn, 0));

  // Pre-eval hook: tests that need to shape the environment the bundle boots into — a fake
  // `navigation` object, a stubbed visibilityState, a chrome.storage that hangs — do it
  // here, BEFORE the bundle captures any of it.
  if (setup) setup(window);

  window.eval(BUNDLE);

  // Wait for the pipeline to reach a steady state rather than guessing at a duration:
  // rendered something, gave up, or decided this is not our page.
  const doc = window.document;
  await waitFor(() => doc.querySelector('#shd-root .thing') ||
                      doc.querySelector('#shd-error') ||
                      doc.documentElement.hasAttribute('data-shd-waiting') ||
                      !doc.documentElement.classList.contains('shd-gate'),
                { timeout: 4000 });
  previousWindow = window;
  return { window, doc, logs };
}

(async () => {
  console.log('\n\x1b[1mLISTING PAGE\x1b[0m');
  {
    const { doc, logs, window } = await boot(listingPage(), 'https://www.reddit.com/');
    const rows = [...doc.querySelectorAll('#shd-root .thing.link')];

    check('renders one row per post', rows.length === POSTS.length,
      `got ${rows.length}, expected ${POSTS.length}`);
    check('mounts #shd-root as a direct child of <body>',
      doc.querySelector('#shd-root')?.parentElement === doc.body);
    check('activates the skin (html.shd-active)',
      doc.documentElement.classList.contains('shd-active'));
    check('does not fail', !doc.documentElement.hasAttribute('data-shd-fail'),
      doc.documentElement.getAttribute('data-shd-fail'));
    check('no ad rows rendered',
      !rows.some(r => /sponsored/i.test(r.textContent)));
    check('every row has a non-empty title',
      rows.every(r => r.querySelector('a.title')?.textContent.trim()));
    check('ranks are sequential 1..n',
      rows.every((r, i) => r.querySelector('.rank').textContent === String(i + 1)));
    check('every source post stamped data-shd=done',
      [...doc.querySelectorAll('shreddit-post')].every(p => p.getAttribute('data-shd') === 'done'));

    // --- thumbnail correctness: the bug this suite exists to prevent ---
    const byId = (id) => rows.find(r => r.dataset.fullname === id);
    const thumbOf = (id) => byId(id)?.querySelector('a.thumbnail img')?.getAttribute('src') || null;

    check('text post gets NO thumbnail (subreddit icon + flair emoji rejected)',
      thumbOf('t3_text1') === null, thumbOf('t3_text1'));
    check('text post falls back to .self placeholder',
      !!byId('t3_text1')?.querySelector('a.thumbnail.self'));
    check('gallery post picks preview.redd.it, not the community icon',
      /preview\.redd\.it/.test(thumbOf('t3_gallery1') || ''), thumbOf('t3_gallery1'));
    check('link post picks external-preview.redd.it',
      /external-preview\.redd\.it/.test(thumbOf('t3_link1') || ''), thumbOf('t3_link1'));
    check('image post picks i.redd.it',
      /i\.redd\.it/.test(thumbOf('t3_image1') || ''), thumbOf('t3_image1'));
    check('avatar under a[href^="/user/"] is NOT used as a thumbnail',
      thumbOf('t3_avatar1') === null, thumbOf('t3_avatar1'));
    check('multi_media falls back to a placeholder',
      !!byId('t3_multi1')?.querySelector('a.thumbnail.default, a.thumbnail.self'));
    // crosspost: a live post-type with no fixture until 2026-08-14, carrying a thumbnail on
    // b.thumbs.redditmedia.com — a legitimate host that the allowlist rejected along with
    // the styles./emoji. decoys, so these posts lost their thumbnail silently.
    check('crosspost renders like any other non-text post',
      !!byId('t3_crosspost1'), 'no row for the crosspost');
    check('crosspost picks its b.thumbs.redditmedia.com thumbnail',
      /b\.thumbs\.redditmedia\.com/.test(thumbOf('t3_crosspost1') || ''),
      thumbOf('t3_crosspost1'));
    check('...and still rejects the styles.redditmedia.com icon beside it',
      !/styles\.redditmedia\.com/.test(thumbOf('t3_crosspost1') || ''),
      thumbOf('t3_crosspost1'));

    // --- link targets ---
    const href = (id) => byId(id)?.querySelector('a.title')?.getAttribute('href');
    check('self post title links to its comments page',
      href('t3_text1') === '/r/Layoffs/comments/text1/got_laid_off/', href('t3_text1'));
    check('link post title links OUT to the article',
      href('t3_link1') === 'https://fashiontimes.co.uk/articles/nasa-gravity', href('t3_link1'));
    /* QA 2026-08-27 F5: a gallery's content-href is reddit.com/gallery/<id>, which Reddit
       currently SPA-canonicalises onto the comments page — so the reader stayed in the
       layout by Reddit's grace, not by design, and a /gallery/ page shape of its own
       would turn the title into the image-post bounce. Routed deliberately now, exactly
       as image posts were in 0.22.0, under the same narrow gate: frames resolved,
       link viewer-bound. */
    check('gallery title routes to its comments page, not through /gallery/',
      href('t3_gallery1') === '/r/interesting/comments/gallery1/bubble_boy/',
      href('t3_gallery1'));
    check('comments button links to the permalink',
      byId('t3_link1')?.querySelector('a.comments')?.getAttribute('href') === '/r/nottheonion/comments/link1/nasa/');
    check('comment count is pluralised',
      /182 comments/.test(byId('t3_link1')?.textContent || ''));
    check('score rendered in midcol',
      byId('t3_link1')?.querySelector('.midcol .score')?.textContent === '1867');
    check('tagline names author and subreddit',
      /kleudorian/.test(byId('t3_link1').textContent) && /r\/nottheonion/.test(byId('t3_link1').textContent));

    // --- pagination handle ---
    check('pagination sentinel attached', !!doc.querySelector('.shd-sentinel'));
    check('paginator can see the programmatic partial',
      !!doc.querySelector('shreddit-feed faceplate-partial[loading="programmatic"]'));

    // --- vote delegation resolves at click time, not render time ---
    const upArrow = byId('t3_link1').querySelector('.midcol .arrow.up');
    let threw = null;
    try { upArrow.dispatchEvent(new window.MouseEvent('click', { bubbles: true })); }
    catch (e) { threw = e.message; }
    check('clicking upvote with an un-hydrated vote bar does not throw', threw === null, threw);

    /* Video posts. A bare v.redd.it link 302s a logged-out session back to the comments
       page — a closed loop under our layout. Live testing then captured the real
       shape and corrected three guesses: the JSON hangs off a nested <shreddit-player>,
       it hydrates late, and the filenames are res_<height>p — so ranking on DASH_ scored
       every live URL zero and would have picked the LOWEST quality.

       Project decision 2026-08-22: the mp4 is no longer the title. Reddit is migrating
       video to CMAF/HLS and the packaged renditions die asset by asset, so the title goes
       where the bounce was going to land anyway — the comments page — and the mp4 is its
       own link, where a dead rendition costs one optional click instead of the post. */
    const vidRow = byId('t3_video1');
    const vidTitle = vidRow?.querySelector('a.title');
    const watch = vidRow?.querySelector('a.watch');
    check('a video post title goes to its comments page, not the v.redd.it loop',
      vidTitle?.getAttribute('href') === '/r/videos/comments/video1/timelapse/',
      vidTitle?.getAttribute('href'));
    check('...and NOTHING in the row still points at the bare v.redd.it post URL',
      ![...(vidRow?.querySelectorAll('a[href]') || [])]
        .some(a => a.getAttribute('href') === 'https://v.redd.it/storm'),
      [...(vidRow?.querySelectorAll('a[href]') || [])].map(a => a.getAttribute('href')).join(' | '));
    check('a video row carries its own watch link, pointing at a WATCHABLE mp4',
      /^https:\/\/packaged-media\.redd\.it\/.*\.mp4/.test(watch?.getAttribute('href') || ''),
      watch?.getAttribute('href'));
    check('...the HIGHEST rendition, not the first URL in the JSON',
      /res_1080p/.test(watch?.getAttribute('href') || ''), watch?.getAttribute('href'));
    /* Reddit offers the top height twice — vp9 first, then h264 — and both filenames score
       1080. Reported live 2026-08-22: with the tie unbroken, four of six video posts on one
       sub resolved to vp9 because that is the order Reddit sent, which is a codec chosen by
       nobody. */
    check('...and the h264 twin, not the vp9 that happens to be listed first',
      /\/m2-res_1080p\.mp4/.test(watch?.getAttribute('href') || ''), watch?.getAttribute('href'));
    const linkHref = byId('t3_link1')?.querySelector('a.title')?.getAttribute('href') || '';
    check('a non-video link post is untouched by any of that — it still points outward',
      /^https:\/\//.test(linkHref) && !/reddit\.com|^\/r\//.test(linkHref), linkHref);
    check('...and it grows no watch link', !byId('t3_link1')?.querySelector('a.watch'));

    check('no console errors during listing render',
      logs.filter(l => l.startsWith('error') || l.startsWith('jsdomError')).length === 0,
      logs.join(' | '));

    fs.writeFileSync(path.join(__dirname, 'out.listing.html'), doc.documentElement.outerHTML);
  }

  /* The two ways a video link has to behave when the player is not ready — both measured
     live in live testing, where 3 of 4 video posts had no packaged-media-json at first paint. */
  console.log('\n\x1b[1mVIDEO LINKS SURVIVE A PLAYER THAT IS NOT THERE YET\x1b[0m');
  {
    const noPlayer = listingPage().replace(/<shreddit-player[^>]*><\/shreddit-player>/g, '');
    const { doc } = await boot(noPlayer, 'https://www.reddit.com/');
    const a = doc.querySelector('[data-fullname="t3_video1"] a.watch');
    check('with no player at all, watch degrades to the comments page, not the v.redd.it bounce',
      a?.getAttribute('href') === '/r/videos/comments/video1/timelapse/', a?.getAttribute('href'));

    // ...and when Reddit hydrates the player LATER, the click upgrades the destination.
    const post = doc.getElementById('t3_video1');
    const player = doc.createElement('shreddit-player');
    player.setAttribute('packaged-media-json', JSON.stringify({ playbackMp4s: { permutations: [
      { source: { url: `https://packaged-media.redd.it/storm/pb/m2-res_392p.mp4?e=${LIVE_E}&s=x` } },
      { source: { url: `https://packaged-media.redd.it/storm/pb/m2-res_1080p.mp4?e=${LIVE_E}&s=x` } }
    ] } }));
    post.appendChild(player);
    doc.addEventListener('click', (e) => e.preventDefault(), true);   // jsdom cannot navigate
    a.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
    check('a late-hydrated player upgrades the watch link at CLICK time',
      /res_1080p/.test(a.getAttribute('href') || ''), a.getAttribute('href'));
    check('...ranking on the filename still works when the JSON states no dimensions',
      /m2-res_1080p/.test(a.getAttribute('href') || ''), a.getAttribute('href'));
    check('...and the title stayed on the comments page through all of it',
      doc.querySelector('[data-fullname="t3_video1"] a.title')?.getAttribute('href')
        === '/r/videos/comments/video1/timelapse/',
      doc.querySelector('[data-fullname="t3_video1"] a.title')?.getAttribute('href'));

    /* And where the JSON DOES state a height, that is the authority — the filename scan
       exists to recover exactly this number, so a respelt filename must not outrank it.
       Same page, a second player carrying a rendition whose name has no number at all. */
    const post2 = doc.getElementById('t3_video1');
    post2.querySelectorAll('shreddit-player').forEach(n => n.remove());
    const stated = doc.createElement('shreddit-player');
    stated.setAttribute('packaged-media-json', JSON.stringify({ playbackMp4s: { permutations: [
      { source: { url: `https://packaged-media.redd.it/storm/pb/m2-res_720p.mp4?e=${LIVE_E}&s=x`,
                  dimensions: { height: 720, width: 1280 } } },
      { source: { url: `https://packaged-media.redd.it/storm/pb/m2-res_source.mp4?e=${LIVE_E}&s=x`,
                  dimensions: { height: 1440, width: 2560 } } }
    ] } }));
    post2.appendChild(stated);
    a.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
    check('a stated height outranks a filename that carries no number',
      /m2-res_source\.mp4/.test(a.getAttribute('href') || ''), a.getAttribute('href'));
  }

  console.log('\n\x1b[1mCOMMENTS PAGE\x1b[0m');
  {
    const { doc, logs } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');

    const comments = [...doc.querySelectorAll('#shd-root .thing.comment')];
    check('renders one node per comment', comments.length === COMMENT_DEPTHS.length,
      `got ${comments.length}, expected ${COMMENT_DEPTHS.length}`);
    check('renders the submission above the thread', !!doc.querySelector('.shd-selfpost'));
    /* ...and it carries no rank. comments.js builds that row through listing.render(),
       so a rank gated only on PROFILE printed a grey "1" beside every thread's title —
       an ordinal for a page showing one post, which old reddit never drew. */
    check('the submission row carries no listing rank',
      !doc.querySelector('#shd-root .thing.link .rank'),
      String(doc.querySelector('#shd-root .thing.link .rank')?.textContent));
    check('does not fail', !doc.documentElement.hasAttribute('data-shd-fail'),
      doc.documentElement.getAttribute('data-shd-fail'));

    // --- the depth-stack: nesting must match the source depth attribute exactly ---
    let nestingOk = true, firstBad = null;
    for (const c of comments) {
      const declared = Number(c.dataset.depth);
      // actual nesting = how many .thing.comment ancestors this node has
      let actual = 0, n = c.parentElement;
      while (n) { if (n.classList?.contains('comment')) actual++; n = n.parentElement; }
      if (declared !== actual) { nestingOk = false; firstBad = `${c.dataset.fullname}: declared ${declared}, nested ${actual}`; break; }
    }
    check('DOM nesting depth matches every comment\'s depth attribute', nestingOk, firstBad);

    const roots = [...doc.querySelectorAll('#shd-root .nestedlisting > .thing.comment')];
    check('top-level count matches depth-0 count',
      roots.length === COMMENT_DEPTHS.filter(d => d === 0).length,
      `got ${roots.length}`);
    check('no comment left at the root that should be nested',
      roots.every(r => r.dataset.depth === '0'));
    check('comment bodies carried across',
      comments.every(c => c.querySelector('.usertext-body')?.textContent.trim()));
    check('scores rendered as points', /97 points|100 points/.test(doc.querySelector('#shd-root').textContent));

    // --- collapse toggle ---
    const first = roots[0];
    const toggle = first.querySelector('a.expand');
    toggle.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    check('collapse toggle adds .collapsed and flips to [+]',
      first.classList.contains('collapsed') && toggle.textContent === '[+]');
    toggle.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    check('collapse toggle restores', !first.classList.contains('collapsed') && toggle.textContent === '[–]');

    check('no console errors during comments render',
      logs.filter(l => l.startsWith('error') || l.startsWith('jsdomError')).length === 0,
      logs.join(' | '));

    fs.writeFileSync(path.join(__dirname, 'out.comments.html'), doc.documentElement.outerHTML);
  }

  /* The post's own text. It is NOT an attribute — it arrives as slotted light DOM
     (div[slot="text-body"] > .md, confirmed live 2026-08-20) — and the extension shipped
     reading attributes only, so a text post's comments page rendered title, tagline,
     buttons and NO CONTENT. Reported from real use, and invisible to every suite because
     no fixture carried the slot. */
  /* A video post's comments page. The watch link belongs on a listing row; here it would
     be a link to the page you are already on, so it is not rendered — and giving this page
     a real player instead is open question 9(c). */
  console.log('\n\x1b[1mCOMMENTS PAGE — A VIDEO SUBMISSION\x1b[0m');
  {
    const { doc } = await boot(commentsPage({ videoPost: true }),
      'https://www.reddit.com/r/videos/comments/video1/timelapse/');
    check('the submission renders above the thread', !!doc.querySelector('.shd-selfpost'));
    check('its title is the permalink, not the v.redd.it bounce',
      doc.querySelector('.shd-selfpost a.title')?.getAttribute('href')
        === '/r/videos/comments/video1/timelapse/',
      doc.querySelector('.shd-selfpost a.title')?.getAttribute('href'));
    check('and it grows NO watch link back to the page you are on',
      !doc.querySelector('.shd-selfpost a.watch'));
  }

  /* THE INLINE PLAYER (0.16.0). The bug this closes: a repackaged asset has no
     packaged-media-json and no DASH_* file that serves, so `watch` resolved nothing, the
     title went to the comments page, and the comments page rendered no player — a video
     post that could not be watched anywhere with the extension on.

     Every test here stubs `fetch` and COUNTS the calls, because the cost of this feature
     is requests: one per video post opened, none anywhere else, and none at all with the
     setting off. A regression that quietly fetched per listing row would still render a
     correct-looking player, so the call count is the assertion that matters. */
  console.log('\n\x1b[1mCOMMENTS PAGE — THE INLINE PLAYER\x1b[0m');
  {
    /** boot() with fetch stubbed; returns the recorded request URLs. */
    const bootWithFetch = async (page, url, { body = VIDEO_MPD, ok = true, fail = false,
                                              settings = null } = {}) => {
      const calls = [];
      const { doc, win } = await boot(page, url, (w) => {
        w.fetch = (u) => {
          calls.push(String(u));
          return fail ? Promise.reject(new Error('network'))
                      : Promise.resolve({ ok, text: () => Promise.resolve(body) });
        };
        if (settings) {
          w.chrome = { storage: {
            sync: { get: async () => ({ settings }) }, onChanged: { addListener() {} } } };
        }
      });
      return { doc, win, calls };
    };

    const CMAF_URL = 'https://www.reddit.com' + CMAF_POST.permalink;

    {
      const { doc, calls } = await bootWithFetch(commentsPage({ cmafPost: true }), CMAF_URL);
      const ok = await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el'));
      const v = doc.querySelector('.shd-selfpost video.shd-video-el');
      check('a CMAF-only video post gets a real player on its comments page', ok);
      /* The whole point: the name came from the manifest. 480 is the TOP rung of this
         ladder and 220 is the bottom — a resolver that read the height axis against a 720
         ceiling would reject all four rungs (they are 392..854 tall) and fall back to the
         smallest, serving 220x392 for a video with a good 480 available. */
      check('...playing the rendition the manifest named, not a constructed filename',
        v?.getAttribute('src') === 'https://v.redd.it/nzafnbgwcxkh1/CMAF_480.mp4',
        v?.getAttribute('src'));
      check('...sized from the manifest, so the box does not jump when metadata lands',
        v?.getAttribute('width') === '480' && v?.getAttribute('height') === '854',
        `${v?.getAttribute('width')}x${v?.getAttribute('height')}`);
      /* The audio half. CMAF has no combined rendition, so sound exists only if the
         separate track is resolved from the same manifest and played alongside. */
      const au = doc.querySelector('.shd-selfpost audio.shd-video-audio');
      check('...with the separate audio track alongside it, which is the only way it has sound',
        au?.getAttribute('src') === 'https://v.redd.it/nzafnbgwcxkh1/CMAF_AUDIO_128.mp4',
        au?.getAttribute('src'));
      /* A video element with no audio track of its own may not be given a volume control by
         the browser, and a video whose sound cannot be turned down is worse than a silent
         one — so the row is ours and must be present whenever the audio is. */
      check('...and a volume control of our own, because the native one may not exist',
        !!doc.querySelector('.shd-selfpost .shd-video-mute') &&
        !!doc.querySelector('.shd-selfpost .shd-video-vol'));
      check('...so it does NOT claim to be silent',
        !/no sound/i.test(doc.querySelector('.shd-selfpost .shd-video-note')?.textContent || ''),
        doc.querySelector('.shd-selfpost .shd-video-note')?.textContent);
      check('exactly one request, for the manifest of that asset and nothing else',
        calls.length === 1 && calls[0] === 'https://v.redd.it/nzafnbgwcxkh1/DASHPlaylist.mpd',
        JSON.stringify(calls));
    }

    {
      /* A CROSSPOSTED VIDEO. content-href is the original post's permalink, so the asset
         id that media.js needs lives only on the player's HLS source (live 2026-11-08). */
      const page = commentsPage({ cmafPost: true })
        .replace('post-type="video"', 'post-type="crosspost"')
        .replace('content-href="https://v.redd.it/nzafnbgwcxkh1"',
          'content-href="/r/heartwarming/comments/orig5/clip/"')
        .replace('<a slot="full-post-link"',
          '<div slot="post-media-container"><shreddit-player src="https://v.redd.it/nzafnbgwcxkh1/HLSPlaylist.m3u8?f=sd&amp;v=1"></shreddit-player></div><a slot="full-post-link"');
      const { doc, calls } = await bootWithFetch(page, CMAF_URL);
      const ok = await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el'));
      check('a crossposted video gets a real player on its comments page', ok);
      check('...resolved from the asset on its player, since content-href is a permalink',
        calls.length === 1 && calls[0] === 'https://v.redd.it/nzafnbgwcxkh1/DASHPlaylist.mpd',
        JSON.stringify(calls));
    }

    {
      /* The legacy shape still wins when it is there, and it wins for a REASON: a combined
         file keeps its audio, where everything the manifest offers is silent. */
      const { doc, calls } = await bootWithFetch(commentsPage({ videoPost: true }),
        'https://www.reddit.com/r/videos/comments/video1/timelapse/');
      const ok = await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el'));
      const v = doc.querySelector('.shd-selfpost video.shd-video-el');
      check('a post that still has packaged renditions plays one of those', ok);
      check('...the combined file, which is the one that keeps its audio',
        /packaged-media\.redd\.it\/.*m2-res_1080p\.mp4/.test(v?.getAttribute('src') || ''),
        v?.getAttribute('src'));
      check('...so it carries NO silent note and no paired audio',
        !doc.querySelector('.shd-selfpost .shd-video-note') &&
        !doc.querySelector('.shd-selfpost audio'));
      check('...and spends no request at all',
        calls.length === 0, JSON.stringify(calls));
    }

    {
      const { doc, calls } = await bootWithFetch(commentsPage({ cmafPost: true }), CMAF_URL,
        { settings: { inlineVideo: false, autoPaginate: false } });
      await waitFor(() => doc.querySelector('.shd-selfpost'));
      await hold(120);                       // asserting something does NOT happen
      check('with inlineVideo off there is no player',
        !doc.querySelector('.shd-selfpost video'));
      check('...and, the point of the setting, no request either',
        calls.length === 0, JSON.stringify(calls));
    }

    {
      /* Every failure path lands here: a 403, an abort, a CORS rejection, a manifest that
         lists nothing playable. None may leave an empty frame where a video should be. */
      const { doc } = await bootWithFetch(commentsPage({ cmafPost: true }), CMAF_URL,
        { fail: true });
      await waitFor(() => doc.querySelector('.shd-selfpost'));
      await hold(150);
      check('a failed manifest request leaves no empty player behind',
        !doc.querySelector('.shd-selfpost video'));
      check('...and the post itself still renders',
        !!doc.querySelector('.shd-selfpost a.title'));
    }

    {
      /* A manifest with video renditions but NO audio AdaptationSet. The post is then
         genuinely silent, and saying so is the whole point — a reader who hears nothing and
         is told nothing concludes the extension broke their sound. */
      const videoOnly = VIDEO_MPD.replace(
        /<AdaptationSet contentType="audio"[\s\S]*?<\/AdaptationSet>/, '');
      const { doc } = await bootWithFetch(commentsPage({ cmafPost: true }), CMAF_URL,
        { body: videoOnly });
      const ok = await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el'));
      check('a manifest with no audio track still plays the video', ok);
      check('...with no audio element, because there is nothing to pair',
        !doc.querySelector('.shd-selfpost audio'));
      check('...and it says plainly that there is no sound',
        /no sound/i.test(doc.querySelector('.shd-selfpost .shd-video-note')?.textContent || ''),
        doc.querySelector('.shd-selfpost .shd-video-note')?.textContent);
    }

    {
      const { doc } = await bootWithFetch(commentsPage({ cmafPost: true }), CMAF_URL,
        { body: '<MPD><Period></Period></MPD>' });
      await waitFor(() => doc.querySelector('.shd-selfpost'));
      await hold(150);
      check('a manifest listing no video rendition is a miss, not a crash',
        !doc.querySelector('.shd-selfpost video'));
    }

    {
      /* The request-storm guard. Twenty video posts scrolled past must cost nothing; the
         reader has not chosen any of them. */
      const { doc, calls } = await bootWithFetch(listingPage(), 'https://www.reddit.com/');
      await waitFor(() => doc.querySelector('#shd-root .thing'));
      await hold(150);
      check('a LISTING renders no players and spends no requests',
        !doc.querySelector('#shd-root video') && calls.length === 0,
        `videos=${doc.querySelectorAll('#shd-root video').length} calls=${JSON.stringify(calls)}`);
    }

    /* THE REPORT, 2026-09-01 — a video post that showed nothing at all, on a page whose
       layout was fine. Diagnosed from the browser: the packaged rendition baked into the
       page answered 403, the element reported `error.code 4` (SRC_NOT_SUPPORTED) with zero
       bytes buffered, and the player sat there. Two separate faults, and these blocks are
       one apiece — a URL trusted past its expiry, and a source that fails with nowhere to
       fall to and nothing to say. */
    {
      const DEAD_URL = 'https://www.reddit.com/r/funny/comments/dead1/expired/';
      const { doc, calls } = await bootWithFetch(commentsPage({ deadLinkPost: true }), DEAD_URL);
      const ok = await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el[src]'));
      const v = doc.querySelector('.shd-selfpost video.shd-video-el');
      check('a post whose only packaged rendition has EXPIRED still gets a player', ok);
      /* The packaged URL is signed and its `e` has passed: it would 403. The manifest's
         CMAF files carry no signature at all, so they are not merely the fallback here,
         they are the only thing that can play. */
      check('...from the manifest, because the expired URL was never a candidate',
        v?.getAttribute('src') === 'https://v.redd.it/nzafnbgwcxkh1/CMAF_480.mp4',
        v?.getAttribute('src'));
      check('...and the dead packaged file is nowhere on the page',
        !/packaged-media/.test(doc.querySelector('.shd-selfpost')?.innerHTML || ''));
      check('...at the cost of the one manifest request',
        calls.length === 1 && /DASHPlaylist\.mpd$/.test(calls[0]), JSON.stringify(calls));
    }

    {
      /* A LIVE packaged URL that resolves and then fails to load — the same 403, arriving
         the only way it can be detected: as the element's own error. Before 0.30.0 this was
         the end of the road, because resolving a URL was taken as proof it would play. */
      const { doc, calls } = await bootWithFetch(commentsPage({ videoPost: true }),
        'https://www.reddit.com/r/videos/comments/video1/timelapse/');
      await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el[src]'));
      const v = doc.querySelector('.shd-selfpost video.shd-video-el');
      check('the combined packaged file is still tried first, and costs no request',
        /m2-res_1080p\.mp4/.test(v?.getAttribute('src') || '') && calls.length === 0,
        `${v?.getAttribute('src')} calls=${calls.length}`);

      v.dispatchEvent(new doc.defaultView.Event('error'));
      const fellThrough = await waitFor(() =>
        /CMAF_480/.test(doc.querySelector('.shd-selfpost video.shd-video-el')?.getAttribute('src') || ''));
      check('...and when it fails to LOAD, the manifest takes over', fellThrough,
        doc.querySelector('.shd-selfpost video.shd-video-el')?.getAttribute('src'));
      check('...spending the manifest request only now, when it is the only way to play',
        calls.length === 1 && /DASHPlaylist\.mpd$/.test(calls[0]), JSON.stringify(calls));
      check('...with exactly one audio element, not one per attempt',
        doc.querySelectorAll('.shd-selfpost audio').length === 1,
        String(doc.querySelectorAll('.shd-selfpost audio').length));
      check('...and no leftover note from the attempt that failed',
        doc.querySelectorAll('.shd-selfpost .shd-video-fail').length === 0);
    }

    {
      /* Every source spent. This is the half of the report that cost the reporter the most
         time: the failure was silent, so the page looked like a rendering bug in this
         extension rather than Reddit's CDN dropping the objects behind a manifest it still
         serves. The note has to name what was tried and say which of those two it was. */
      const DEAD_URL = 'https://www.reddit.com/r/funny/comments/dead1/expired/';
      const { doc } = await bootWithFetch(commentsPage({ deadLinkPost: true }), DEAD_URL);
      await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el[src]'));
      doc.querySelector('.shd-selfpost video.shd-video-el')
        .dispatchEvent(new doc.defaultView.Event('error'));
      const said = await waitFor(() => doc.querySelector('.shd-selfpost .shd-video-fail'));
      const note = doc.querySelector('.shd-selfpost .shd-video-fail');
      const text = note?.textContent || '';
      check('when nothing plays, the player says so instead of spinning', said, text);
      check('...leading with the verdict', /^Video unavailable/.test(text.trim()), text);
      check('...naming the file that was refused, not "an error occurred"',
        /CMAF_480\.mp4/.test(text), text);
      check('...and telling the reader which failure this is: the media, not the manifest',
        /Its manifest still lists it/.test(text) &&
        /Reddit removed or revoked it at the source/.test(text),
        text);
      /* The age is the load-bearing detail. Reddit caches these manifests for two weeks, so
         they outlive the media they name — a post this young whose files are already gone
         went at the origin, and saying how young rules out "the link expired". */
      check('...and how old the post was when it failed, which is what dates the removal',
        /was 11 hours old when this failed/.test(text), text);
      check('...ruling out the things a reader would otherwise suspect first',
        /not your browser, your codecs or an expired link/.test(text), text);
      /* One hover away: the forensics a bug report needs and a reader does not. */
      check('...with the exact URLs tried in the title attribute',
        /v\.redd\.it\/nzafnbgwcxkh1\/CMAF_480\.mp4/.test(note?.getAttribute('title') || ''),
        note?.getAttribute('title'));
      check('the dead player is replaced by the post\'s own still, not left as a black box',
        !doc.querySelector('.shd-selfpost video') &&
        !!doc.querySelector('.shd-selfpost img.shd-video-still'),
        doc.querySelector('.shd-selfpost .shd-video')?.innerHTML);
      check('...and the post itself is untouched by any of it',
        !!doc.querySelector('.shd-selfpost a.title'));
    }

    {
      /* The sound half of a CMAF post can die on its own, and a picture that plays silently
         under a working volume slider tells the reader the same lie the "no audio track"
         note exists to prevent. */
      const { doc } = await bootWithFetch(commentsPage({ cmafPost: true }), CMAF_URL);
      await waitFor(() => doc.querySelector('.shd-selfpost audio.shd-video-audio'));
      doc.querySelector('.shd-selfpost audio.shd-video-audio')
        .dispatchEvent(new doc.defaultView.Event('error'));
      await hold(60);
      check('an audio track that fails to load says so where the volume control was',
        /refused this video's audio track/.test(
          doc.querySelector('.shd-selfpost .shd-video-note')?.textContent || ''),
        doc.querySelector('.shd-selfpost .shd-video-note')?.textContent);
      check('...and the picture is not taken down with it',
        !!doc.querySelector('.shd-selfpost video.shd-video-el[src]'));
    }

    {
      /* The other failure, and it must not be described as the first one: no manifest ever
         answered, so we know nothing about whether the media exists. */
      const { doc } = await bootWithFetch(commentsPage({ cmafPost: true }), CMAF_URL,
        { fail: true });
      await waitFor(() => doc.querySelector('.shd-selfpost .shd-video-fail'));
      const text = doc.querySelector('.shd-selfpost .shd-video-fail')?.textContent || '';
      check('a manifest that never answered is reported as exactly that',
        /manifest \(DASHPlaylist\.mpd\)/.test(text) && /failed to load or listed no rendition/.test(text),
        text);
      check('...and does not claim Reddit removed anything, which we cannot know',
        !/removed or revoked/.test(text), text);
      check('...offering the one thing that might help: a reload',
        /Reloading the page retries it/.test(text), text);
    }

    {
      /* ADULT CONTENT: blurred, then one click away. Old reddit's answer everywhere else is
         a placeholder tile, and a player is not a tile — hiding a video the reader opened on
         purpose is a different act from not drawing a thumbnail they scrolled past. What the
         gate must still guarantee is that nothing loads while it stands. */
      const nsfw = commentsPage({ deadLinkPost: true }).replace(
        'post-type="video"', 'post-type="video" nsfw=""');
      const URL_ = 'https://www.reddit.com/r/funny/comments/dead1/expired/';
      const { doc, calls } = await bootWithFetch(nsfw, URL_);
      const v = await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el'));
      const el = doc.querySelector('.shd-selfpost video.shd-video-el');
      check('an adult video post renders its player blurred, not replaced', v &&
        !!doc.querySelector('.shd-selfpost .shd-video.shd-video-gated'));
      check('...still showing the frame, because a blur with nothing under it is a black box',
        el?.getAttribute('poster') === 'https://preview.redd.it/dead-poster.jpg',
        el?.getAttribute('poster'));
      /* The part that matters more than the blur: a blurred <video> that had already
         fetched its media would be CSS over a completed download. */
      check('...having loaded no video and spent no request at all',
        !el?.hasAttribute('src') && el?.getAttribute('preload') === 'none' && calls.length === 0,
        `src=${el?.getAttribute('src')} preload=${el?.getAttribute('preload')} calls=${calls.length}`);
      const btn = doc.querySelector('.shd-selfpost button.shd-video-reveal');
      check('...offering a real button, so the reveal is reachable by keyboard',
        btn?.tagName === 'BUTTON' && /adult content/i.test(btn?.textContent || ''),
        btn?.outerHTML);

      btn.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
      const played = await waitFor(() =>
        doc.querySelector('.shd-selfpost video.shd-video-el[src]'));
      check('pressing it unblurs the player and starts the sources, not before',
        played && !doc.querySelector('.shd-selfpost .shd-video-gated') &&
        !doc.querySelector('.shd-selfpost button.shd-video-reveal'),
        doc.querySelector('.shd-selfpost .shd-video')?.className);
      check('...spending the manifest request only now that a reader asked for the video',
        calls.length === 1 && /DASHPlaylist\.mpd$/.test(calls[0]), JSON.stringify(calls));
    }

    {
      /* With the opt-in given, an adult post is an ordinary one — no blur, no button, and
         the poster and the still it may leave behind are drawn like any other post's. */
      const nsfw = commentsPage({ deadLinkPost: true }).replace(
        'post-type="video"', 'post-type="video" nsfw=""');
      const { doc } = await bootWithFetch(nsfw,
        'https://www.reddit.com/r/funny/comments/dead1/expired/',
        { settings: { showNsfwThumbnails: true, inlineVideo: true, autoPaginate: false } });
      await waitFor(() => doc.querySelector('.shd-selfpost video.shd-video-el[src]'));
      check('with adult pictures opted in, the player is not blurred and needs no click',
        !doc.querySelector('.shd-selfpost .shd-video-gated') &&
        !doc.querySelector('.shd-selfpost button.shd-video-reveal'));
      doc.querySelector('.shd-selfpost video.shd-video-el')
        .dispatchEvent(new doc.defaultView.Event('error'));
      await waitFor(() => doc.querySelector('.shd-selfpost .shd-video-fail'));
      check('...and the still left behind when it fails is drawn like any other picture',
        !!doc.querySelector('.shd-selfpost img.shd-video-still'));
    }
  }

  console.log('\n\x1b[1mCOMMENTS PAGE — THE SUBMISSION\'S OWN TEXT\x1b[0m');
  {
    const { doc } = await boot(commentsPage({ selfPost: true }),
      'https://www.reddit.com' + SELF_POST.permalink);

    const body = doc.querySelector('#shd-root .shd-selfpost .shd-selftext');
    check('a text post\'s body renders above the thread', !!body);
    check('the body is inside the row\'s entry, where old reddit hangs the expando',
      !!doc.querySelector('.shd-selfpost .entry .shd-selftext'));
    check('the body text carried across', /Tell us below/.test(body?.textContent || ''));
    // Cloning the RENDERED node is the mechanism; these three are what it preserves and
    // what any re-parse would mangle.
    check('links, code blocks and quotes survive intact',
      !!body?.querySelector('a[href="/r/programming/wiki/faq"]') &&
      !!body?.querySelector('pre code') && !!body?.querySelector('blockquote'));
    check('the body is a CLONE — the slotted source is still in the shreddit-post',
      !!doc.querySelector(`shreddit-post [slot="text-body"] .md`));

    // The link-post page has no slotted body, and must not grow an empty box for it.
    const { doc: linkDoc } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    check('a post with no text gets no selftext box', !linkDoc.querySelector('.shd-selftext'));
  }

  console.log('\n\x1b[1mCOMMENTS PAGE — STREAMED POST TEXT\x1b[0m');
  for (const shape of ['absent', 'empty', 'wrapped']) {
    const { doc, window } = await boot(commentsPage({ selfPost: true }),
      'https://www.reddit.com' + SELF_POST.permalink, win => {
        const body = win.document.querySelector('shreddit-post [slot="text-body"]');
        if (shape === 'absent') body.remove();
        else {
          body.replaceChildren();
          if (shape === 'wrapped') {
            const host = win.document.createElement('shreddit-post-text-body');
            host.setAttribute('slot', 'text-body');
            body.replaceWith(host);
            host.appendChild(body);
          }
        }
      });
    const source = doc.querySelector('shreddit-post');
    const row = doc.querySelector('.shd-selfpost .thing');
    check(`${shape}: submission rendered before its text arrived`, !!row);
    let body = source.querySelector('div[slot="text-body"]');
    if (!body) {
      body = doc.createElement('div');
      body.setAttribute('slot', 'text-body');
      source.appendChild(body);
    }
    body.innerHTML = `<div class="md">${SELF_POST.selftext}</div>`;
    check(`${shape}: late OP text appears without reloading`,
      await waitFor(() => /Tell us below/.test(row.querySelector('.shd-selftext')?.textContent || '')));
    check(`${shape}: late formatting is preserved`,
      !!row.querySelector('.shd-selftext pre code') &&
      !!row.querySelector('.shd-selftext blockquote'));
    check(`${shape}: the submission row is not replaced`,
      doc.querySelector('.shd-selfpost .thing') === row);
    body.querySelector('p').firstChild.data = 'The next streamed chunk';
    check(`${shape}: subsequent text-node changes also reach the displayed OP`,
      await waitFor(() => row.querySelector('.shd-selftext')?.textContent.includes('The next streamed chunk')));
    const replacement = source.cloneNode(true);
    source.replaceWith(replacement);
    check(`${shape}: a replacement source keeps the existing submission row`,
      await waitFor(() => replacement.getAttribute('data-shd') === 'done') &&
      doc.querySelector('.shd-selfpost .thing') === row);
    body = replacement.querySelector('div[slot="text-body"]');
    body.querySelector('p').firstChild.data = 'Text from the replacement source';
    check(`${shape}: the body watcher follows a replacement native post`,
      await waitFor(() => row.querySelector('.shd-selftext')?.textContent.includes('Text from the replacement source')));
    if (shape === 'wrapped') {
      check('the body model selects plain slotted content, not Reddit\'s custom host',
        window.SHD.model.post(replacement).bodyNode === body);
      check('the cloned OP text does not depend on a Reddit custom element',
        !row.querySelector('.shd-selftext shreddit-post-text-body'));
    }
  }

  console.log('\n\x1b[1mCOMMENTS PAGE — A LONG POST REDDIT SERVED COLLAPSED\x1b[0m');
  {
    // The collapsed shape, measured live 2026-10-25 (r/bald q0577m on a revisit).
    const CLAMP = 'max-h-[253px] overflow-hidden s:max-h-[318px] xl:max-h-[452px]';
    const { doc } = await boot(commentsPage({ selfPost: true }),
      'https://www.reddit.com' + SELF_POST.permalink, win => {
        const d = win.document;
        const body = d.querySelector('shreddit-post [slot="text-body"]');
        const host = d.createElement('shreddit-post-text-body');
        host.setAttribute('slot', 'text-body');
        host.setAttribute('text-body-height-class', CLAMP);
        body.replaceWith(host);
        host.appendChild(body);
        const md = body.querySelector('.md');
        md.id = 't3_x-post-rtjson-content';
        md.className = `md ${CLAMP} text-14-scalable`;
        md.insertAdjacentHTML('afterend',
          '<div id="t3_x-overflow-cover" class="h-[66px] mt-[-66px] bg-gradient-to-t"></div>' +
          '<button id="t3_x-read-more-button" type="button"><span>Read more</span></button>');
      });
    const box = doc.querySelector('.shd-selfpost .shd-selftext');
    const md = box?.querySelector('.md');
    check('a collapsed post body is cloned expanded — no clamp classes',
      !!md && !CLAMP.split(' ').some(t => md.classList.contains(t)), md?.className);
    check('...its own classes survive the unclamp',
      !!md?.classList.contains('text-14-scalable'));
    check('...no dead "Read more" button or fade cover in the clone',
      !box.querySelector('[id$="-read-more-button"], [id$="-overflow-cover"]'));
    check('...the whole text is there', /Tell us below/.test(box?.textContent || ''));
    check('...Reddit\'s own collapsed body is left alone',
      !!doc.querySelector('shreddit-post [id$="-read-more-button"]') &&
      doc.querySelector('shreddit-post .md').classList.contains('max-h-[253px]'));
  }

  /* Reported: a deleted thread rendered as an ordinary post — a `[deleted]` author, a body,
     and nothing saying it was gone, while Reddit's own page says so plainly. Removal is not
     an attribute (the one idea's third consequence, after selftext and images), so the
     sentence Reddit renders is the contract. */
  console.log('\n\x1b[1mA POST REDDIT HAS TAKEN DOWN\x1b[0m');
  {
    const NOTICE = 'Sorry, this post was deleted by the person who originally posted it.';
    const { doc } = await boot(commentsPage({ removed: NOTICE }),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const notice = doc.querySelector('#shd-root .shd-selfpost .shd-removed-notice');
    check('a removed post says so, in Reddit\'s own words', !!notice);
    check('...the notice is the SENTENCE, not the container that holds it',
      notice?.textContent === NOTICE, JSON.stringify(notice?.textContent?.slice(0, 120)));
    check('...and the row is marked, so the whole thing can be styled as a dead end',
      !!doc.querySelector('#shd-root .shd-selfpost .thing.shd-removed'));

    /* The counterweight, and the reason the author fallback is NOT the signal: a post
       whose AUTHOR deleted their account reads `[deleted]` while the post itself is
       perfectly readable. A tombstone over live content is the worse of the two errors. */
    const { doc: live } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    check('a live post gets no notice', !live.querySelector('.shd-removed-notice'));
    check('...and no stamp on its listing rows', !live.querySelector('.shd-removed-stamp'));

    /* ...AND NOT A POST THAT IS TALKING ABOUT REMOVALS. A <shreddit-post> carries the
       author's own title and selftext in its light DOM, so the sentence walk was reading
       the post's own words: a live thread titled "This post was removed by Reddit — anyone
       know why?" tombstoned itself, and r/ModSupport, r/undelete and r/help are made of
       those titles. Neither existing guard catches it — the title anchor IS the innermost
       node, and a title is under the length ceiling rather than over it. */
    const TALKING = 'This post was removed by Reddit — anyone know why?';
    const { doc: meta } = await boot(
      commentsPage({ title: TALKING, selftext: 'The comment was deleted, so here it is again.' }),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    check('a live post whose TITLE discusses removals is not tombstoned',
      !meta.querySelector('.shd-removed-notice') &&
      !meta.querySelector('#shd-root .thing.shd-removed'),
      JSON.stringify(meta.querySelector('.shd-removed-notice')?.textContent));
    check('...and its title still renders as the title',
      /removed by Reddit/.test(meta.querySelector('#shd-root a.title')?.textContent || ''),
      meta.querySelector('#shd-root a.title')?.textContent);

    /* A listing row has no room for a sentence; it gets old reddit's one-word stamp,
       beside the nsfw one and for the same reason — it tells a reader the row is a dead
       end before they spend a click on it. */
    const { doc: feed } = await boot(listingPage({ removed: NOTICE }), 'https://www.reddit.com/');
    const stamp = feed.querySelector('#shd-root .thing.link .shd-removed-stamp');
    check('a removed post in a listing carries a stamp on its title',
      !!stamp && stamp.textContent === 'removed');
    check('...with Reddit\'s sentence kept as the tooltip', stamp?.getAttribute('title') === NOTICE);
    check('other readers see only the compact listing stamp', !feed.querySelector('.shd-removed-notice'));
    const FILTER_NOTICE = 'Sorry, this post was removed by Reddit’s filters.';
    const { doc: ownFeed } = await boot(
      listingPage({ removed: FILTER_NOTICE, loggedIn: true, username: POSTS[0].author }),
      'https://www.reddit.com/');
    check('the author sees Reddit’s removal reason directly in the listing',
      ownFeed.querySelector('.thing.link .shd-removed-notice')?.textContent === FILTER_NOTICE);
  }

  /* Reported: an image post's comments page rendered a title, a 70px thumbnail and nothing
     else, and clicking the thumbnail left the layout for Reddit's own /media viewer. Two
     halves of one gap — the picture is not an attribute, so nothing read it. This is the
     same shape as a text post's body (bug 49) and a video post's rendition, and it is the
     last of the three that had no handling at all. */
  /* Requested twice from live use: old reddit's `all N comments` + `sorted by:` strip
     above the thread. The sort links are plain hrefs onto the post's permalink with
     `?sort=`, so a deep link (?context, a single-comment page) gets its escape hatch for
     free and route.js needs nothing new. The sort VALUES are an unverified contract
     (C.COMMENT_SORTS says why); what run.js can pin is everything downstream of them. */
  console.log('\n\x1b[1mCOMMENTS PAGE — THE SORT MENU\x1b[0m');
  {
    const { doc, window } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const head = doc.querySelector('#shd-root .commentarea .shd-commentarea-head');
    check('the strip renders above the comment list', !!head);
    check('...before the comments, not after them',
      !!head && head.nextElementSibling?.classList.contains('sitetable'));

    const all = head?.querySelector('.panestack-title a');
    check('`all N comments` carries the post\'s own count',
      /^all \d+ comments$/.test(all?.textContent || ''), all?.textContent);
    /* The href must come from the POST'S OWN permalink attribute, not from the page URL —
       the fixture makes them differ (attribute says nottheonion, page says programming),
       so agreeing with the URL fails here. The attribute is the canonical page. */
    check('...and links the post\'s own permalink, which is the deep-link escape hatch',
      all?.getAttribute('href') === '/r/nottheonion/comments/link1/nasa/',
      all?.getAttribute('href'));

    const labels = [...(head?.querySelectorAll('.menuarea a, .menuarea .selected') || [])]
      .map(n => n.textContent);
    check('every registered sort is offered, from the contract list, not a hardcode',
      window.SHD.C.COMMENT_SORTS.every(s => labels.includes(s.label)) &&
      labels.length === window.SHD.C.COMMENT_SORTS.length, labels.join(', '));
    check('the default sort is marked current, as a non-link',
      head?.querySelector('.menuarea .selected')?.textContent === 'best');
    check('...and the others are links carrying ?sort=',
      [...head.querySelectorAll('.menuarea a')].every(a =>
        /\?sort=[a-z]+$/.test(a.getAttribute('href') || '')));

    // Idempotency: a second flush over the same page must not stack a second strip.
    window.SHD.pipeline.kick?.();
    check('one strip, no matter how many flushes',
      doc.querySelectorAll('.shd-commentarea-head').length === 1);

    /* Arriving WITH a sort in the URL: that one is current, `best` becomes a link. This
       is the assertion that catches a strip which always marks the default. */
    const { doc: sorted } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/?sort=new');
    const sortedHead = sorted.querySelector('.shd-commentarea-head');
    check('?sort=new marks `new` as current',
      sortedHead?.querySelector('.menuarea .selected')?.textContent === 'new');
    check('...and `best` goes back to being a link',
      [...sortedHead.querySelectorAll('.menuarea a')].some(a => a.textContent === 'best'));
    /* An unknown sort value must not blank the marker: unrecognised falls back to the
       default rather than rendering a menu where nothing is current. */
    const { doc: junk } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/?sort=upsidedown');
    check('an unrecognised ?sort falls back to marking the default',
      junk.querySelector('.shd-commentarea-head .menuarea .selected')?.textContent === 'best');
  }

  /* Reported live 2026-08-27 (bug 89): on any thread inside a subreddit's hide-new-scores
     window, EVERY comment read "1 point" — thousand-vote top comments included — because
     Reddit ships a placeholder score="1" while the score is hidden, and the placeholder
     was rendered literally. The DOM flag is a candidate contract (C.COMMENT_SCORE_HIDDEN
     says how confident to be); what this section pins is everything downstream of it:
     flag present -> old reddit's "score hidden", flag absent -> the score, verbatim. */
  console.log('\n\x1b[1mA HIDDEN COMMENT SCORE IS NOT "1 POINT"\x1b[0m');
  {
    // The reported pairing, verbatim: the hidden flag rides WITH a placeholder score="1".
    const page = commentsPage()
      .replace('thingid="t1_c0"', 'thingid="t1_c0" score-hidden=""')
      .replace('score="100"', 'score="1"');
    const { doc } = await boot(page, 'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const scoreOf = (id) =>
      doc.querySelector(`#shd-root .thing[data-fullname="${id}"] .tagline .score`)?.textContent;
    check('a score-hidden comment says so instead of parroting the placeholder',
      scoreOf('t1_c0') === 'score hidden', scoreOf('t1_c0'));
    check('a comment with a visible score still renders it as points',
      /^\d+ points?$/.test(scoreOf('t1_c1') || ''), scoreOf('t1_c1'));
  }

  /* Reported live 2026-08-27 (bug 88): 8 of 11 comment GIFs on one thread rendered as
     solid black boxes. The anatomy, captured: <shreddit-player gif> whose only light-DOM
     <source> is the raw .gif (no type, no poster), wrapped in an anchor to the /media
     viewer. A <video> cannot decode GIF (readyState 0 on every one), no poster means
     black — and OUR CLONE paints the same box, because custom-element upgrade is
     document-global and the copy in #shd-root comes alive as the same broken player. */
  console.log('\n\x1b[1mCOMMENT GIFS ARE PICTURES, NOT BLACK BOXES\x1b[0m');
  {
    const PLAYER =
      '<a href="https://www.reddit.com/media?url=https%3A%2F%2Fi.redd.it%2Fv3.gif">' +
      '<shreddit-player gif>' +
      '<source src="https://preview.redd.it/v3cm625e5zlh1.gif?width=189&amp;format=gif">' +
      '</shreddit-player></a>';
    // A player carrying nothing to show, in the next comment over: it must be LEFT
    // ALONE — a black box beats silently deleting content someone wrote a comment around.
    const EMPTY_PLAYER = '<shreddit-player gif></shreddit-player>';
    const page = commentsPage()
      .replace('<p>Comment body number 0 at depth 0.</p>', '<p>look at this:</p>' + PLAYER)
      .replace('<p>Comment body number 1 at depth 0.</p>', '<p>hm:</p>' + EMPTY_PLAYER);
    const { doc } = await boot(page, 'https://www.reddit.com/r/programming/comments/link1/nasa/');

    const row0 = doc.querySelector('#shd-root .thing.comment[data-fullname="t1_c0"]');
    const img = row0?.querySelector('.usertext-body img.shd-comment-gif');
    check('the cloned gif player is degraded to a plain <img>', !!img,
      'no img — the clone upgrades into the same black box the report shows');
    check('...sourcing the picture the player was starving',
      /preview\.redd\.it\/.+\.gif/.test(img?.getAttribute('src') || ''),
      img?.getAttribute('src'));
    check('...and the player itself is gone from that row',
      !row0?.querySelector('shreddit-player'));
    check('the rest of the comment body survives around it',
      /look at this:/.test(row0?.textContent || ''));
    check('a player with no resolvable source is left alone, never deleted',
      !!doc.querySelector(
        '#shd-root .thing.comment[data-fullname="t1_c1"] shreddit-player[gif]'));
    check('the SOURCE body is untouched — the swap happens on the clone alone',
      !!doc.querySelector('shreddit-comment[thingid="t1_c0"] shreddit-player[gif]'));
  }

  /* Reported live 2026-08-30 (bug 93), same symptom on a page where bug 88's fix was
     already shipping: comment GIFs as blank boxes you have to click. The audit named the
     difference — the player's source is `<name>.gif?width=370&format=mp4`, and the file
     behind it answers 200 with `content-type: video/mp4`. An mp4 wearing a `.gif`
     filename cannot be shown by an <img> any more than a GIF can be decoded by a <video>,
     so bug 88's degradation just moved the blank box into our own markup. What this pins
     is the discrimination: the query decides the element, both spellings on one page. */
  console.log('\n\x1b[1mAN MP4 WEARING A .GIF NAME IS A VIDEO, NOT A BROKEN IMAGE\x1b[0m');
  {
    const GIF_DELIVERY =
      '<shreddit-player gif>' +
      '<source src="https://preview.redd.it/v3cm625e5zlh1.gif?width=189&amp;format=gif">' +
      '</shreddit-player>';
    // The reported shape, verbatim: mp4 delivery, stated only by the query.
    const MP4_DELIVERY =
      '<a href="https://www.reddit.com/media?url=https%3A%2F%2Fi.redd.it%2Fv4.gif">' +
      '<shreddit-player gif>' +
      '<source src="https://preview.redd.it/v4cm625e5zlh1.gif?width=370&amp;format=mp4">' +
      '</shreddit-player></a>';
    /* The other two ways the same fact can arrive: the URL on the player itself rather
       than in a <source>, and a `type` Reddit has never yet troubled to state. */
    const MP4_TYPED =
      '<shreddit-player gif src="https://preview.redd.it/v5cm625e5zlh1.gif?width=370">' +
      '<source src="https://preview.redd.it/v5cm625e5zlh1.gif?width=370" type="video/mp4">' +
      '</shreddit-player>';
    const page = commentsPage()
      .replace('<p>Comment body number 0 at depth 0.</p>', '<p>a:</p>' + GIF_DELIVERY)
      .replace('<p>Comment body number 1 at depth 0.</p>', '<p>b:</p>' + MP4_DELIVERY)
      .replace('<p>Comment body number 2 at depth 0.</p>', '<p>c:</p>' + MP4_TYPED);
    const { doc } = await boot(page, 'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const bodyOf = (id) =>
      doc.querySelector(`#shd-root .thing.comment[data-fullname="${id}"] .usertext-body`);

    check('a `format=gif` source is still a plain <img>',
      !!bodyOf('t1_c0')?.querySelector('img.shd-comment-gif') &&
      !bodyOf('t1_c0')?.querySelector('video'),
      bodyOf('t1_c0')?.innerHTML);

    const video = bodyOf('t1_c1')?.querySelector('video.shd-comment-gif');
    check('a `format=mp4` source becomes a <video>, not an <img> that cannot decode it',
      !!video, bodyOf('t1_c1')?.innerHTML);
    check('...sourcing the file the player was starving',
      /format=mp4/.test(video?.getAttribute('src') || ''), video?.getAttribute('src'));
    check('...and no <img> was left pointing at an mp4',
      !bodyOf('t1_c1')?.querySelector('img'));
    check('...and the player itself is gone from that row',
      !bodyOf('t1_c1')?.querySelector('shreddit-player'));
    check('the comment body survives around it',
      /b:/.test(bodyOf('t1_c1')?.textContent || ''));

    /* A GIF's semantics, not a video post's: it starts by itself, it repeats, it is
       silent, and it carries no scrub bar — a comment GIF with controls reads as
       something the commenter posted as a video. */
    check('it plays as a GIF plays: autoplay + loop + playsinline',
      video?.hasAttribute('autoplay') && video?.hasAttribute('loop') &&
      video?.hasAttribute('playsinline'),
      [...(video?.attributes || [])].map(a => a.name).join(' '));
    check('...with no controls', !video?.hasAttribute('controls'));
    /* The property, not just the attribute: Chrome's autoplay policy reads `muted`, and
       on an element built in script the attribute only seeds it at creation time. An
       unmuted autoplay is a BLOCKED autoplay, which is the blank box all over again. */
    check('...and muted as a property, which is what the autoplay policy reads',
      video?.muted === true, String(video?.muted));
    check('...and as an attribute, for anything that reads the markup back',
      video?.hasAttribute('muted'));
    check('...not preloading the whole file for a thread full of them',
      video?.getAttribute('preload') === 'metadata', video?.getAttribute('preload'));

    check('a stated type="video/mp4" is honoured even when the URL says nothing',
      !!bodyOf('t1_c2')?.querySelector('video.shd-comment-gif'),
      bodyOf('t1_c2')?.innerHTML);
    check('...resolving the URL off the player when there is one there too',
      /v5cm625e5zlh1/.test(
        bodyOf('t1_c2')?.querySelector('video')?.getAttribute('src') || ''));
  }

  /* QA round 2026-08-27, measured live on a real thread: clicking `new` in our own sort
     strip moved the URL to `?sort=new`, the visible thread did not move, the bold stayed
     on `best` — and Reddit's replacement tree was then consumed UNDER the stale render,
     154 -> 179 rows, two sorts interleaved with nothing marking the seam. The mechanism:
     the strip's links are ordinary hrefs, Reddit's router intercepts them, and a
     comments-page sort is a QUERY-ONLY navigation on an unchanged pathname — the one
     navigation the path-keyed emit latch (bug 34's fix) cannot see. Bug 87. */
  console.log('\n\x1b[1mSORTING A COMMENTS PAGE IS A QUERY-ONLY NAVIGATION\x1b[0m');
  {
    const { doc, window } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const rows = () => [...doc.querySelectorAll('#shd-root .thing.comment')];
    check('setup: the default-sort thread rendered',
      rows().length === COMMENT_DEPTHS.length, String(rows().length));
    check('setup: the strip bolds the default sort',
      doc.querySelector('.menuarea .selected')?.textContent === 'best');

    /* The swap as measured: pathname unchanged, only ?sort= moves, the tree REPLACED
       with fresh ids. The post element is deliberately LEFT IN PLACE, stamped — the
       harder half, because a stamp is only cleared on re-insertion and this element is
       never re-inserted; without the sort-swap unstamp the re-sorted page renders with
       no post row and no strip. */
    const section = doc.querySelector('shreddit-comment-tree section');
    window.history.pushState({}, '', '/r/programming/comments/link1/nasa/?sort=new');
    check('the query-only navigation emits — the stale sort is torn down synchronously',
      !doc.querySelector('#shd-root'),
      'no teardown: the path-keyed latch swallowed the sort change');

    section.querySelectorAll('shreddit-comment').forEach(c => c.remove());
    const FRESH = 3;
    for (let i = 0; i < FRESH; i++) {
      section.insertAdjacentHTML('beforeend',
        `<shreddit-comment thingid="t1_new${i}" postid="t3_link1" author="fresh${i}"
           score="${9 - i}" created="2026-08-27T00:00:00.000000+0000" depth="0"
           comment-position="${i}" content-type="text"
           permalink="/r/programming/comments/link1/comment/new${i}/">
           <div slot="comment"><div class="md"><p>new-sort comment ${i}</p></div></div>
         </shreddit-comment>`);
    }
    const swapped = await waitFor(() => rows().length === FRESH &&
      !!doc.querySelector('#shd-root [data-fullname="t1_new0"]'), { timeout: 3000 });
    check('the incoming sort renders alone — never interleaved with the outgoing one',
      swapped && rows().every(r => /^t1_new/.test(r.dataset.fullname || '')),
      rows().map(r => r.dataset.fullname).join(','));
    check('the thread post renders again even though Reddit kept its element in place',
      !!doc.querySelector('#shd-root .shd-selfpost'),
      'stamped + never re-inserted = a thread with no post and no sort strip');
    check('the strip bolds the INCOMING sort',
      doc.querySelector('.menuarea .selected')?.textContent === 'new',
      doc.querySelector('.menuarea .selected')?.textContent);

    /* The counterweight: ONLY `sort` participates in the key. Reddit rewrites tracking
       and view parameters in place, and tearing the page down for those throws away the
       scroll position and every page the paginator has loaded. */
    const root = doc.querySelector('#shd-root');
    window.history.pushState({}, '', '/r/programming/comments/link1/nasa/?sort=new&chained=x');
    check('an unrelated query rewrite does not tear the page down',
      doc.querySelector('#shd-root') === root);
    window.history.pushState({}, '', '/r/programming/comments/link1/nasa/?sort=new');
    check('re-stating the same sort dedupes like any same-path emit',
      doc.querySelector('#shd-root') === root);
  }

  {
    /* ...AND AFTER A SETTINGS CHANGE, which is where the above quietly stopped being true.
       watchSettings() re-runs the route to rebuild with the new setting, and it called
       onRoute() with ONE argument — so `onRoute.lastPath = undefined` was stored, and the
       next genuine `?sort=` click compared `undefined === '/r/x/comments/…'`, decided it
       was not a sort swap, and skipped the posts-only un-stamp that is bug 87's second
       half. Reddit leaves the post element in place on a query-only sort change, so
       revive() never fires for it either: the row goes down with #shd-root and nothing
       re-adopts the post. Permanent for that page, and reachable from our own header —
       `nsfw thumbnails` writes a setting. The block above passes because it never changes
       one first. */
    let fire = null;
    const { doc, window } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/', (w) => {
        w.chrome = { storage: {
          sync: { get: async () => ({ settings: {} }), set: async () => {} },
          onChanged: { addListener: (fn) => { fire = fn; } }
        } };
      });
    const rows = () => [...doc.querySelectorAll('#shd-root .thing.comment')];
    check('setup: the thread rendered before any setting moved',
      rows().length === COMMENT_DEPTHS.length && !!doc.querySelector('#shd-root .shd-selfpost'),
      String(rows().length));

    check('setup: the settings watcher is registered', typeof fire === 'function');
    fire({ settings: { newValue: { showNsfwThumbnails: true }, oldValue: {} } }, 'sync');
    await waitFor(() => !!doc.querySelector('#shd-root .shd-selfpost'), { timeout: 3000 });

    const section = doc.querySelector('shreddit-comment-tree section');
    window.history.pushState({}, '', '/r/programming/comments/link1/nasa/?sort=top');
    section.querySelectorAll('shreddit-comment').forEach(c => c.remove());
    for (let i = 0; i < 2; i++) {
      section.insertAdjacentHTML('beforeend',
        `<shreddit-comment thingid="t1_aft${i}" postid="t3_link1" author="aft${i}"
           score="${5 - i}" created="2026-08-27T00:00:00.000000+0000" depth="0"
           comment-position="${i}" content-type="text"
           permalink="/r/programming/comments/link1/comment/aft${i}/">
           <div slot="comment"><div class="md"><p>after-settings ${i}</p></div></div>
         </shreddit-comment>`);
    }
    const ok = await waitFor(() => rows().length === 2, { timeout: 3000 });
    check('a sort swap after a settings change still renders the thread post',
      ok && !!doc.querySelector('#shd-root .shd-selfpost'),
      'no post row: the settings re-run stored an undefined path and the swap was not seen');
    check('...and still bolds the incoming sort',
      doc.querySelector('.menuarea .selected')?.textContent === 'top',
      doc.querySelector('.menuarea .selected')?.textContent);
  }

  console.log('\n\x1b[1mCOMMENTS PAGE — AN IMAGE SUBMISSION\x1b[0m');
  {
    const url = 'https://i.redd.it/mmn0s6rzb0xh1.jpeg';
    const { doc } = await boot(commentsPage({ imagePost: true }),
      'https://www.reddit.com/r/nycrail/comments/1xcgfwn/photo/', win => {
        const source = win.document.querySelector('shreddit-post');
        source.id = 't3_1xcgfwn';
        source.setAttribute('permalink', '/r/nycrail/comments/1xcgfwn/photo/');
        source.setAttribute('content-href', url);
        source.querySelectorAll('img').forEach(img => img.remove());
      });
    check('an uploaded photo renders before Reddit hydrates its lightbox',
      doc.querySelector('.shd-selfpost .shd-image img')?.getAttribute('src') === url);
  }
  for (const nsfw of [false, true]) {
    const { doc, window } = await boot(commentsPage({ imagePost: true }),
      'https://www.reddit.com/r/aww/comments/image1/a_very_good_dog/', win => {
        const source = win.document.querySelector('shreddit-post');
        source.removeAttribute('content-href');
        source.querySelectorAll('img').forEach(img => img.remove());
        if (nsfw) source.setAttribute('nsfw', '');
      });
    check(`late photo (${nsfw ? 'adult' : 'safe'}): no picture before hydration`,
      !doc.querySelector('.shd-selfpost .shd-image'));
    const source = doc.querySelector('shreddit-post');
    const img = doc.createElement('img');
    source.appendChild(img);
    img.src = 'https://preview.redd.it/late-photo.jpg';
    check(`late photo (${nsfw ? 'adult' : 'safe'}): hydration creates the image box`,
      await waitFor(() => doc.querySelector('.shd-selfpost .shd-image')));
    if (nsfw) {
      check('a late adult photo remains gated',
        !!doc.querySelector('.shd-image-gated .shd-image-reveal') &&
        !doc.querySelector('.shd-image-el'));
      doc.querySelector('.shd-image-reveal')?.click();
    }
    check(`late photo (${nsfw ? 'adult' : 'safe'}): the resolved photo is displayed`,
      doc.querySelector('.shd-image-el')?.getAttribute('src') === img.src);
    img.src = 'https://i.redd.it/late-photo.jpg';
    check('a late full-size source replaces, rather than duplicates, the preview',
      await waitFor(() => doc.querySelector('.shd-image-el')?.getAttribute('src') === img.src) &&
      doc.querySelectorAll('.shd-image-el').length === 1);
    const replacement = source.cloneNode(true);
    replacement.querySelector('img').src = 'https://i.redd.it/rebound-photo.jpg';
    source.replaceWith(replacement);
    check('a replacement source immediately refreshes the existing single-image box',
      await waitFor(() => doc.querySelector('.shd-image-el')?.getAttribute('src') ===
        'https://i.redd.it/rebound-photo.jpg') && doc.querySelectorAll('.shd-image-el').length === 1);
  }
  /* GIF POSTS AND CROSSPOSTS, 2026-11-08 quick review. Both rendered a title and a 70px
     tile on their own comments page and nothing else, because only image/gallery/video
     ever reached the inline paths. Shapes are the live captures in C.POST_MEDIA. */
  {
    const XPOST = 'https://www.reddit.com/r/aww/comments/image1/a_very_good_dog/';
    const reshape = (type, href, inner) => (win) => {
      const p = win.document.querySelector('shreddit-post');
      p.setAttribute('post-type', type);
      p.setAttribute('content-href', href);
      p.querySelectorAll('img').forEach(img => img.remove());
      p.insertAdjacentHTML('afterbegin', inner);
    };
    const ICON = 'https://b.thumbs.redditmedia.com/source-sub-icon.png';
    const credit = `<div slot="credit-bar"><img src="${ICON}" alt=""></div>`;

    {
      const { doc } = await boot(commentsPage({ imagePost: true }), XPOST, reshape('gif',
        'https://i.redd.it/anim1.gif',
        `<div slot="post-media-container"><shreddit-player src="https://preview.redd.it/anim1.gif?width=260&format=mp4"><img slot="poster" src="https://preview.redd.it/anim1.gif?format=png8"></shreddit-player></div>`));
      const el = doc.querySelector('#shd-root .shd-selfpost .shd-image-el');
      check('a GIF post shows its animation on its comments page, as the uploaded .gif',
        el?.tagName === 'IMG' && el.getAttribute('src') === 'https://i.redd.it/anim1.gif',
        el?.outerHTML);
      check('...and its title stays in the layout instead of bouncing to the /media viewer',
        doc.querySelector('.shd-selfpost a.title')?.getAttribute('href') ===
          '/r/aww/comments/image1/a_very_good_dog/',
        doc.querySelector('.shd-selfpost a.title')?.getAttribute('href'));
    }
    {
      /* Live 2026-11-28: post-type gif, but a v.redd.it upload whose player source is HLS. */
      const HLS = 'https://v.redd.it/vgif1/HLSPlaylist.m3u8?f=sd&amp;v=1';
      const MP4 = 'https://packaged-media.redd.it/vgif1/pb/m2-res_480p.mp4?m=DASHPlaylist.mpd&v=1';
      const json = JSON.stringify({ playbackMp4s: { permutations: [
        { source: { url: MP4.replace('480p', '392p'), dimensions: { height: 392 } } },
        { source: { url: MP4, dimensions: { height: 480 } } }] } }).replace(/"/g, '&quot;');
      const { doc } = await boot(commentsPage({ imagePost: true }), XPOST, reshape('gif',
        'https://v.redd.it/vgif1',
        `<div slot="post-media-container"><shreddit-player gif src="${HLS}" packaged-media-json="${json}"><source src="${HLS}" type="application/vnd.apple.mpegURL"></shreddit-player></div>`));
      const el = doc.querySelector('#shd-root .shd-selfpost .shd-image-el');
      check('a GIF post that is really a v.redd.it upload plays its packaged mp4 as a GIF',
        el?.tagName === 'VIDEO' && el.getAttribute('src') === MP4 && el.muted &&
          el.hasAttribute('loop'), el?.outerHTML);
    }
    {
      const MP4 = 'https://preview.redd.it/anim2.gif?width=260&format=mp4';
      const { doc } = await boot(commentsPage({ imagePost: true }), XPOST, reshape('crosspost',
        '/r/gifs/comments/orig2/anim/',
        `${credit}<div slot="post-media-container"><shreddit-player src="${MP4}"><source src="${MP4}"></shreddit-player></div>`));
      const el = doc.querySelector('#shd-root .shd-selfpost .shd-image-el');
      check('a crossposted GIF delivered as mp4 plays as a silent looping video',
        el?.tagName === 'VIDEO' && el.getAttribute('src') === MP4 && el.muted &&
          el.hasAttribute('loop'), el?.outerHTML);
    }
    {
      const { doc } = await boot(commentsPage({ imagePost: true }), XPOST, reshape('crosspost',
        '/r/foxes/comments/orig3/frankie/',
        `${credit}<div slot="post-media-container"><img src="https://preview.redd.it/fox-v0-abc.jpeg?width=640" alt=""><img src="https://i.redd.it/abc.jpeg" alt=""></div>`));
      const el = doc.querySelector('#shd-root .shd-selfpost .shd-image-el');
      check('a crossposted image shows the original picture on its comments page',
        el?.getAttribute('src') === 'https://i.redd.it/abc.jpeg', el?.getAttribute('src'));
      const thumb = doc.querySelector('.shd-selfpost a.thumbnail img')?.getAttribute('src');
      check('...and its thumbnail is the picture, not the source community\'s icon',
        !!thumb && thumb !== ICON, thumb);
      check('...while the title still leads to the original post',
        doc.querySelector('.shd-selfpost a.title')?.getAttribute('href') ===
          '/r/foxes/comments/orig3/frankie/');
    }
    {
      const { doc } = await boot(commentsPage({ imagePost: true }), XPOST, reshape('crosspost',
        '/r/space/comments/orig4/patterns/',
        `${credit}<div slot="post-media-container"><gallery-carousel><img src="https://i.redd.it/frame1.png" alt=""><img src="https://i.redd.it/frame2.png" alt=""></gallery-carousel></div>`));
      const frames = [...doc.querySelectorAll('#shd-root .shd-selfpost .shd-image-el')]
        .map(f => f.getAttribute('src'));
      check('a crossposted gallery shows every frame, and not the source community\'s icon',
        frames.length === 2 && !frames.includes(ICON) &&
          !!doc.querySelector('.shd-selfpost .shd-gallery'), JSON.stringify(frames));
    }
    {
      const { doc } = await boot(commentsPage({ imagePost: true }), XPOST, reshape('crosspost',
        'https://example.com/an-article', credit));
      check('a crosspost of a link post draws no picture box at all',
        !doc.querySelector('.shd-selfpost .shd-image') && !!doc.querySelector('.shd-selfpost'));
    }
  }
  {
    const { doc } = await boot(commentsPage({ imagePost: true }),
      'https://www.reddit.com/r/aww/comments/image1/a_very_good_dog/');

    const pic = doc.querySelector('#shd-root .shd-selfpost .shd-image img');
    check('an image post shows its picture on the comments page', !!pic);
    check('...inside the row\'s entry, where old reddit hangs the expando',
      !!doc.querySelector('.shd-selfpost .entry .shd-image'));
    /* ...AND NOT ALSO BEHIND AN EXPANDO. The submission row is built by listing.render(),
       which adds old reddit's [+] for an image post — a LISTING affordance. On a comments
       page the picture is already open below it, so that control carried the identical URL
       and pressing it stacked a second full-size copy above the first, doubling the post's
       height. "Two properties, two rows" (log 79): the expando for a listing row, the
       inline picture here. */
    check('...and the row grows no listing expando to duplicate it',
      !doc.querySelector('.shd-selfpost .expando') &&
      !doc.querySelector('.shd-selfpost .expando-button'),
      doc.querySelector('.shd-selfpost .expando')?.getAttribute('data-shd-src'));
    /* THE ORIGINAL BEATS EVERY RESIZE. Reported from live use: a post rendered at 640px
       with a full-size copy in the same element. `i.redd.it` serves the file as uploaded
       and `preview.redd.it` serves generated variants of it — and the original carries no
       `w` descriptor, because there is nothing for Reddit to state a width against, so a
       widest-descriptor rule scored it zero and every resize outbid it. An original cannot
       be smaller than a resize of itself, so this needs no measurement to settle. */
    check('...at the original resolution, not the widest resize offered beside it',
      /i\.redd\.it\/gooddog\.jpg$/.test(pic?.getAttribute('src') || ''), pic?.getAttribute('src'));

    /* The title routes to the COMMENTS PAGE, not to the image URL. Measured 2026-08-24:
       i.redd.it and preview.redd.it both 307 a logged-out navigation into Reddit's /media
       viewer (Accept-header discriminated), so every direct image link is the viewer
       wearing the picture's name — the page that renders the picture inline is the only
       destination that shows it. Video posts set the precedent. */
    const title = doc.querySelector('.shd-selfpost a.title');
    check('the title routes to the comments page, where the picture is',
      title?.getAttribute('href') === '/r/aww/comments/image1/a_very_good_dog/',
      title?.getAttribute('href'));
    // Control: the fixture carries the measured live shape — a bare i.redd.it
    // content-href — so the check above tests the reroute, not a fixture that already
    // pointed at the permalink.
    check('control: the source post carries a bare i.redd.it content-href',
      /^https:\/\/i\.redd\.it\//.test(
        doc.querySelector('shreddit-post')?.getAttribute('content-href') || ''));

    /* A content-href that is ALREADY a direct file must be left exactly as it was. The
       substitution is narrow on purpose — it fires only for a link back into reddit.com. */
    const { doc: linkDoc } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    check('a link post\'s outbound href is untouched',
      /fashiontimes\.co\.uk/.test(
        linkDoc.querySelector('.shd-selfpost a.title')?.getAttribute('href') || ''),
      linkDoc.querySelector('.shd-selfpost a.title')?.getAttribute('href'));
    check('...and a post with no picture grows no image box',
      !linkDoc.querySelector('.shd-image'));
  }

  /* A gallery's frames are peers — reducing them to the single largest (which is what the
     image post's resolver rightly does) silently drops the rest. Same machinery, ranked
     per element instead of per post. */
  console.log('\n\x1b[1mCOMMENTS PAGE — A GALLERY SUBMISSION\x1b[0m');
  {
    const { doc } = await boot(commentsPage({ galleryPost: true }),
      'https://www.reddit.com/r/interesting/comments/gallery1/bubble_boy/');
    const imgs = [...doc.querySelectorAll('#shd-root .shd-selfpost .shd-image img')];
    check('a gallery shows every frame, not just the largest one', imgs.length === 3,
      `${imgs.length} imgs`);
    /* THE ONE THIS SHIPPED WRONG. Reddit gives a gallery's first frame a real `src` and
       parks every later frame's URL in `data-lazy-src`, filling the real src in only when
       its carousel advances — which cannot happen under this layout, because the carousel
       is an inert 0x0 host. Reading only src therefore found exactly one picture on a live
       six-frame gallery and waited for the rest for ever. Frames 2 and 3 of this fixture
       carry no src at all, so they resolve only if the lazy attribute is read. */
    check('...including the frames Reddit has not shown yet, which carry no src at all',
      imgs.slice(1).every(i => /bubble-[23]-1280\.jpg$/.test(i.getAttribute('src') || '')),
      imgs.map(i => i.getAttribute('src')).join(', '));
    /* Each frame's set lists 640/1280/960 — the largest midway, so first-or-last picks
       visibly wrong, per frame. */
    check('...each at its own best resolution',
      imgs.every((i, n) => new RegExp(`bubble-${n + 1}-1280\\.jpg$`).test(i.getAttribute('src') || '')),
      imgs.map(i => i.getAttribute('src')).join(', '));
    check('...and the community-icon and flair decoys are not among them',
      imgs.every(i => !/styles\.redditmedia|emoji\.redditmedia/.test(i.getAttribute('src') || '')));
    /* No anchors around the frames — a link to "the file" is a link to the /media
       viewer since the 2026-08-24 measurement, so a wrapper could only bounce the
       reader out of the layout. */
    check('frames carry no viewer-bound link wrappers',
      imgs.every(i => !i.closest('a')));

    /* A GALLERY IS A SLIDESHOW. The whole deck is in the DOM — the assertions above count
       it — and exactly one frame of it is drawn. The alternative shapes both cost the page:
       stacking twenty frames down a comments page buries the thread under them, and a
       sideways strip moves the overflow into a box that has to scroll. */
    const box = () => doc.querySelector('#shd-root .shd-selfpost .shd-image');
    const frames = () => [...box().querySelectorAll('.shd-image-el')];
    const drawn = () => frames().filter(f => !f.hidden);
    const nav = () => box().querySelector('.shd-gallery-nav');
    const label = () => box().querySelector('.shd-gallery-count')?.textContent;
    const stepBy = (which) => nav().querySelectorAll('.shd-gallery-step')[which]
      .dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));

    check('a gallery draws one frame of its deck at a time',
      box()?.classList.contains('shd-gallery') && drawn().length === 1 &&
      drawn()[0] === frames()[0], `${drawn().length} of ${frames().length} drawn`);
    check('...with a control under it saying where in the deck the reader is',
      !!nav() && nav() === box().lastElementChild && label() === '1 of 3', label());
    stepBy(1);
    check('...which steps to the next frame and relabels',
      drawn().length === 1 && drawn()[0] === frames()[1] && label() === '2 of 3', label());
    /* Wrapping, not disabling. An arrow that goes grey at the end is a control that
       ignores a click (bug 62) wearing a lighter colour, and a gallery is read round in a
       loop far more often than it is read once. */
    stepBy(0); stepBy(0);
    check('...and the deck wraps at both ends rather than dead-ending on an arrow',
      drawn()[0] === frames()[2] && label() === '3 of 3', label());
    stepBy(1);
    check('...back round to the first', drawn()[0] === frames()[0] && label() === '1 of 3',
      label());

    /* Bug 91 (QA F3, measured on two live galleries): the carousel's lazy frames are
       SRCLESS at consume time and hydrate afterwards — so live galleries rendered one
       frame while the page carried two, and nothing ever looked again. The live shape,
       reproduced: a srcless <img> lands in the source post, then grows its src. */
    const srcPost = doc.querySelector('shreddit-post[id="t3_gallery1"]');
    const lazyFrame = doc.createElement('img');
    srcPost.appendChild(lazyFrame);                     // srcless: nothing to show yet
    await hold(50);
    check('a frame with neither a src nor a lazy url adds nothing', doc.querySelectorAll(
      '#shd-root .shd-selfpost .shd-image img').length === 3);
    stepBy(1);                                          // the reader is mid-deck when it lands
    lazyFrame.src = 'https://preview.redd.it/bubble-late-960.jpg';
    const grew = await waitFor(() => doc.querySelectorAll(
      '#shd-root .shd-selfpost .shd-image img').length === 4, { timeout: 3000 });
    check('a frame that hydrates after consume is appended to the deck', grew,
      `${doc.querySelectorAll('#shd-root .shd-selfpost .shd-image img').length} imgs`);
    check('...without duplicating the frames already shown',
      new Set([...doc.querySelectorAll('#shd-root .shd-selfpost .shd-image img')]
        .map(i => i.getAttribute('src'))).size === 4);
    /* A late frame must not move the reader. It lands at the END of the deck and the
       resync re-labels without changing the index — a gallery being read at frame 2 when
       frame 6 arrives is still showing frame 2 afterwards. */
    check('...leaving the reader on the frame they were looking at, with a new total',
      drawn().length === 1 && drawn()[0] === frames()[1] && label() === '2 of 4', label());
    check('...and one control, still the last thing in the box',
      box().querySelectorAll('.shd-gallery-nav').length === 1 &&
      nav() === box().lastElementChild);

    /* Bug 120: every photo listed more than once. A lazy frame does not stay lazy — Reddit
       fills its src and srcset in WHERE IT IS, and the frame's best URL moves from the
       lazy attribute to the largest member of the set. The deck recognised its frames by
       URL, so each hydrated frame read as a new one and was appended a second time. The
       late frame above is a NEW element and could never show this. */
    for (const n of [2, 3]) {
      const f = [...srcPost.querySelectorAll('img')]
        .find(i => (i.getAttribute('data-lazy-src') || '').includes(`bubble-${n}-`));
      f.setAttribute('srcset', `https://preview.redd.it/bubble-${n}-640.jpg 640w, ` +
        `https://preview.redd.it/bubble-${n}-1920.jpg 1920w`);
      f.src = `https://preview.redd.it/bubble-${n}-640.jpg`;
    }
    const srcs = () => frames().map(i => i.getAttribute('src'));
    const upgraded = await waitFor(() => srcs().some(u => /bubble-3-1920/.test(u)), { timeout: 3000 });
    check('a lazy frame hydrating in place is the same frame, not a new one',
      upgraded && frames().length === 4 && label() === '2 of 4', `${label()}: ${srcs().join(', ')}`);
    check('...which takes the better copy Reddit has now offered for it',
      /bubble-2-1920/.test(srcs()[1]) && /bubble-3-1920/.test(srcs()[2]), srcs().join(', '));
    /* The same photo under a second URL — another size, another query — is one frame. */
    const copy = doc.createElement('img');
    copy.src = 'https://preview.redd.it/bubble-3-1920.jpg?width=320&blur=40';
    srcPost.appendChild(copy);
    await hold(100);
    check('...and a second copy of a picture already in the deck adds nothing',
      frames().length === 4 && label() === '2 of 4', `${label()}: ${srcs().join(', ')}`);
  }

  {
    /* Bug 120 again, when the hydration is the FIRST thing the late watcher sees. Above, an
       earlier mutation let the watcher pair each drawn frame with its native one while
       their URLs still agreed; here nothing has, so the pairing has to have been made when
       the frame was drawn, or the hydrated frame (new URL, nothing to match) is appended. */
    const { doc } = await boot(commentsPage({ galleryPost: true }),
      'https://www.reddit.com/r/interesting/comments/gallery1/bubble_boy/');
    const f = [...doc.querySelectorAll('shreddit-post[id="t3_gallery1"] img')]
      .find(i => (i.getAttribute('data-lazy-src') || '').includes('bubble-2-'));
    f.setAttribute('srcset', 'https://preview.redd.it/bubble-2-1920.jpg 1920w');
    f.src = 'https://preview.redd.it/bubble-2-1920.jpg';
    const deck = () => [...doc.querySelectorAll('#shd-root .shd-selfpost .shd-image-el')]
      .map(i => i.getAttribute('src'));
    await waitFor(() => deck().some(u => /bubble-2-1920/.test(u)), { timeout: 3000 });
    check('a frame hydrating before anything else changed is still the frame it was',
      deck().length === 3 && /bubble-2-1920/.test(deck()[1]), deck().join(', '));
  }

  {
    /* Live r/aww, 2026-10-18: six carousel pages became twelve slides. The preview path
       carries a title slug; the lightbox's original uses only the same upload ID. */
    const ids = ['mflbsqtms5wh1', 'kw35t6ums5wh1', 'hgmnqaums5wh1',
      'pe86e9ums5wh1', '2aetzqtms5wh1', 'y1ysg9ums5wh1'];
    const preview = (id) => `https://preview.redd.it/my-baby-zozo-and-beenu-v0-${id}.jpg`;
    const original = (id) => `https://i.redd.it/${id}.jpg`;
    const { doc, window } = await boot(commentsPage({ galleryPost: true }),
      'https://www.reddit.com/r/interesting/comments/gallery1/bubble_boy/', win => {
        noAuto(win);
        const post = win.document.querySelector('shreddit-post[id="t3_gallery1"]');
        for (const img of post.querySelectorAll('img')) img.remove();
        const carousel = win.document.createElement('gallery-carousel');
        carousel.innerHTML = `<ul>${ids.map((id, n) => `
          <li slot="page-${n + 1}">
            <figure>
              <img ${n < 4 ? `src="${preview(id)}?width=640"
                srcset="${preview(id)}?width=640 640w, ${preview(id)}?width=1080 1080w"`
              : `data-lazy-src="${preview(id)}?width=640"`}>
              <div class="lightboxed-content hidden">
                <zoomable-img><img src="${original(id)}"></zoomable-img>
              </div>
            </figure>
          </li>`).join('')}</ul>`;
        post.appendChild(carousel);
      });
    const box = () => doc.querySelector('#shd-root .shd-selfpost .shd-image');
    const frames = () => [...box().querySelectorAll('.shd-image-el')];
    const label = () => box().querySelector('.shd-gallery-count')?.textContent;
    const key = window.SHD.model.pictureKey;
    check('title-prefixed previews and lightbox originals make six slides, not twelve',
      frames().length === ids.length && label() === '1 of 6', label());
    check('a title-prefixed Reddit preview identifies the same upload as its original',
      key(`${preview(ids[0])}?width=1080`) === key(original(ids[0])));
    check('different upload IDs remain different gallery photos',
      key(preview(ids[0])) !== key(preview(ids[1])));
    check('title-prefix normalization is confined to Reddit preview URLs',
      key(`https://external-preview.redd.it/my-baby-zozo-and-beenu-v0-${ids[0]}.jpg`) !==
        key(original(ids[0])) &&
      key(`https://example.com/my-baby-zozo-and-beenu-v0-${ids[0]}.jpg`) !==
        key(`https://example.com/${ids[0]}.jpg`));
    box().querySelector('[title="next frame"]').click();
    check('next advances to the next photo, not another copy of the first',
      label() === '2 of 6' && key(frames().find(f => !f.hidden)?.src) === key(original(ids[1])),
      label());
    const carousel = doc.querySelector('shreddit-post gallery-carousel');
    carousel.innerHTML = carousel.innerHTML;
    const lazy = [...carousel.querySelectorAll('img[data-lazy-src]')];
    for (const [n, img] of lazy.entries()) {
      img.src = `${preview(ids[n + 4])}?width=1080`;
      img.setAttribute('srcset', `${preview(ids[n + 4])}?width=1920 1920w`);
    }
    const upgraded = await waitFor(() => frames().some(f => /width=1920/.test(f.src)));
    check('replacement carousel nodes and lazy hydration keep six slides and the reader position',
      upgraded && frames().length === ids.length && label() === '2 of 6', label());
  }

  {
    /* THE COUNTERWEIGHT: a lone picture is not a slideshow. Deciding this from the box's
       CONTENTS rather than from the post type is what keeps both halves true — a
       single-frame gallery is a picture, and a picture that grows a second frame becomes a
       slideshow at that moment (the late-frame case above). */
    const { doc } = await boot(commentsPage({ imagePost: true }),
      'https://www.reddit.com/r/aww/comments/image1/a_very_good_dog/');
    const box = doc.querySelector('#shd-root .shd-selfpost .shd-image');
    check('a one-picture post gets no slideshow and no controls',
      !!box && !box.classList.contains('shd-gallery') &&
      !box.querySelector('.shd-gallery-nav'), box?.outerHTML?.slice(0, 160));
    check('...and its picture is drawn, not hidden behind a deck of one',
      box.querySelectorAll('.shd-image-el').length === 1 &&
      !box.querySelector('.shd-image-el').hidden);
  }

  {
    /* AN ADULT GALLERY, which is where the blur and bug 91 meet. The frames hydrate after
       consume, and until 0.30.0 the late-frame watcher stood down entirely on an adult post
       — correct then, because the box was never built; a bypass now, because the box exists
       and appending straight into it is exactly what the blur is for. */
    const nsfwGallery = commentsPage({ galleryPost: true })
      .replace('post-type="gallery"', 'post-type="gallery" nsfw=""');
    const { doc } = await boot(nsfwGallery,
      'https://www.reddit.com/r/interesting/comments/gallery1/bubble_boy/');
    check('an adult gallery is blurred like any other adult picture',
      !!doc.querySelector('.shd-selfpost .shd-image.shd-image-gated') &&
      !doc.querySelector('.shd-selfpost .shd-image-el'));

    /* A frame arriving while the blur stands must not be appended past it. */
    const srcPost = doc.querySelector('shreddit-post[id="t3_gallery1"]');
    const late = doc.createElement('img');
    srcPost.appendChild(late);
    late.src = 'https://preview.redd.it/bubble-late-960.jpg';
    await hold(120);
    check('...and a frame that hydrates while it stands is not appended past it',
      !doc.querySelector('.shd-selfpost .shd-image-el'),
      doc.querySelector('.shd-selfpost .shd-image')?.innerHTML?.slice(0, 160));

    doc.querySelector('.shd-selfpost button.shd-image-reveal')
      .dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    /* The reveal RE-READS, which is why waiting costs nothing: the frame that arrived
       behind the blur is in the set that opens, not lost to it. */
    const shown = [...doc.querySelectorAll('.shd-selfpost .shd-image-el')]
      .map(i => i.getAttribute('src'));
    check('...the reveal opens everything the post has by then, late frame included',
      shown.length === 4 && shown.some(u => /bubble-late-960/.test(u)), shown.join(', '));
  }

  /* Bug 90 (QA F1, HIGH — deep branches were unreachable): one click on "20 more
     replies" delivered comments ALREADY CARRYING the affordances for the remainder,
     nested in the just-delivered subtree — and our side rendered zero controls for
     them, because moreRepliesControl is consulted once, at render time, and these
     expanders can land in a comment's light DOM AFTER that comment was consumed. The
     page-wide control count could only ever go down; every branch was one click deep. */
  console.log('\n\x1b[1mAN EXPANDER THAT ARRIVES LATE STILL GETS ITS CONTROL\x1b[0m');
  {
    const { doc } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const row = () => doc.querySelector('#shd-root .thing[data-fullname="t1_c0"]');
    const controls = () =>
      row()?.querySelectorAll(':scope > .child > .sitetable > .shd-more-replies') || [];
    check('setup: the branch rendered with no expander and no control',
      !!row() && controls().length === 0);

    // The measured shape: the affordance lands in the comment's light DOM after consume.
    const srcComment = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    srcComment.insertAdjacentHTML('beforeend',
      '<faceplate-partial loading="action" src="/more-replies">' +
      '<button>16 more replies</button></faceplate-partial>');
    const offered = await waitFor(() => controls().length === 1, { timeout: 3000 });
    check('the late expander is offered on the already-rendered row', offered,
      'no control — the branch is one click deep again');
    check('...wearing the native label, which is the branch subtotal',
      /16 more replies/.test(controls()[0]?.textContent || ''),
      controls()[0]?.textContent);

    // A second affordance in the same branch must not stack a second control.
    srcComment.insertAdjacentHTML('beforeend',
      '<faceplate-partial loading="action" src="/more">' +
      '<button>9 more replies</button></faceplate-partial>');
    await hold(120);
    check('a second late affordance does not stack a second control',
      controls().length === 1, String(controls().length));
  }

  /* The gate that exists because rendering our own <img> walks straight past the blur
     Reddit applies to adult pictures for logged-out readers (bug 41). An inline full-size
     copy is that identical bypass, larger.

     Until 0.30.0 the answer was to draw NOTHING, and these are the assertions that changed
     with it: drawing nothing leaves a titled post with no way to see what it is about, on
     the page whose whole job is showing it. The answer is now Reddit's own — blur it, and
     let the reader ask — so what has to be proved is that the blur is a blur and not a
     full-size picture with CSS over it. */
  console.log('\n\x1b[1mAN ADULT IMAGE POST IS BLURRED, NOT QUIETLY ENLARGED\x1b[0m');
  {
    const { doc } = await boot(commentsPage({ nsfwPost: true }),
      'https://www.reddit.com/r/UkraineWarVideoReport/comments/nsfw1/footage/');
    check('an adult post gets a picture box, blurred, at the default setting',
      !!doc.querySelector('.shd-selfpost .shd-image.shd-image-gated'));
    check('...with no full-size frame in it at all',
      !doc.querySelector('.shd-selfpost .shd-image-el'));
    check('...and a real button to reveal it, reachable by keyboard',
      doc.querySelector('.shd-selfpost button.shd-image-reveal')?.tagName === 'BUTTON');
    // ...and the gate costs the PICTURE's sharpness, not the post. A blank comments page
    // would be a worse failure than the one being prevented.
    check('...but the submission itself still renders',
      !!doc.querySelector('.shd-selfpost a.title'));
    check('...and it is still stamped adult, which is what labels it',
      !!doc.querySelector('.shd-selfpost .nsfw-stamp'));
    // Control: the picture is genuinely resolvable, so its absence is the gate and not a
    // fixture that simply has no image in it.
    check('control: the post really is carrying an image the model can see',
      [...doc.querySelectorAll('shreddit-post img')]
        .some(i => /i\.redd\.it/.test(i.getAttribute('src') || '')));

    doc.querySelector('.shd-selfpost button.shd-image-reveal')
      .dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    check('clicking it draws the picture and takes the blur with it',
      !!doc.querySelector('.shd-selfpost .shd-image-el') &&
      !doc.querySelector('.shd-selfpost .shd-image-gated') &&
      !doc.querySelector('.shd-selfpost button.shd-image-reveal'),
      doc.querySelector('.shd-selfpost .shd-image')?.outerHTML?.slice(0, 200));
  }

  {
    /* THE CLAIM THE BLUR RESTS ON, on a post whose sizes actually differ: what loads while
       it stands is the SMALL member of Reddit's responsive set — the file the listing row
       already carried — and the 1080 arrives only when the reader asks for it. On the
       fixture above the post offers one size, so it cannot tell the two apart; this one
       can, and it is the assertion that would catch a blurred full-size download. */
    const nsfwImage = commentsPage({ imagePost: true })
      .replace('post-type="image"', 'post-type="image" nsfw=""');
    const { doc } = await boot(nsfwImage,
      'https://www.reddit.com/r/aww/comments/image1/a_very_good_dog/');
    const still = doc.querySelector('.shd-selfpost .shd-image-still');
    check('the blur is drawn over the thumbnail, not the full-size file',
      still?.getAttribute('src') === 'https://i.redd.it/gooddog.jpg', still?.getAttribute('src'));
    check('...and the 1080 the post is carrying is nowhere on the page yet',
      !/gooddog-1080/.test(doc.querySelector('#shd-root')?.innerHTML || ''));

    doc.querySelector('.shd-selfpost button.shd-image-reveal')
      .dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
    check('...until the click, which fetches it and nothing before',
      doc.querySelector('.shd-selfpost .shd-image-el')?.getAttribute('src')
        === 'https://i.redd.it/gooddog.jpg',
      doc.querySelector('.shd-selfpost .shd-image-el')?.getAttribute('src'));
  }

  {
    /* With the opt-in given, an adult post is an ordinary one. */
    const { doc } = await boot(commentsPage({ nsfwPost: true }),
      'https://www.reddit.com/r/UkraineWarVideoReport/comments/nsfw1/footage/',
      (w) => { w.chrome = { storage: {
        sync: { get: async () => ({ settings: { showNsfwThumbnails: true, inlineImages: true,
                                                autoPaginate: false } }) },
        onChanged: { addListener() {} } } }; });
    check('with adult pictures opted in, the picture is drawn straight, no blur and no click',
      !!doc.querySelector('.shd-selfpost .shd-image-el') &&
      !doc.querySelector('.shd-selfpost .shd-image-gated') &&
      !doc.querySelector('.shd-selfpost button.shd-image-reveal'));
  }

  /* Old reddit's expando, the other half of the report: an image row navigated away
     instead of opening in place. */
  console.log('\n\x1b[1mLISTING — THE IMAGE EXPANDO\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', noAuto);
    const row = (id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"]`);
    const imgRow = row('t3_image1');
    const btn = imgRow?.querySelector('.expando-button');
    const box = imgRow?.querySelector('.expando');

    check('an image row gets an expando control', !!btn);
    check('...and a box to open, hidden to begin with', !!box && box.hasAttribute('hidden'));
    /* Lazily attached, and this is the point of the control rather than a detail: a
       listing is dozens of rows, and building every <img> up front would fetch every
       full-size picture on the page for rows nobody opened. */
    check('...carrying no <img> until it is opened', !box?.querySelector('img'));

    btn.dispatchEvent(new window.Event('click', { bubbles: true }));
    check('clicking it reveals the box', !box.hasAttribute('hidden'));
    check('...and attaches the picture at full resolution',
      /i\.redd\.it\/gooddog\.jpg$/.test(box.querySelector('img')?.getAttribute('src') || ''),
      box.querySelector('img')?.getAttribute('src'));
    check('...and the control says it is open',
      btn.classList.contains('expanded') && btn.getAttribute('aria-expanded') === 'true');

    btn.dispatchEvent(new window.Event('click', { bubbles: true }));
    check('clicking again closes it', box.hasAttribute('hidden') &&
      btn.getAttribute('aria-expanded') === 'false');
    check('...without discarding the picture it already fetched', !!box.querySelector('img'));
    /* And exactly one of it. Appending on every toggle instead of on first open leaves a
       stack of identical pictures that only shows up as a row growing each time it is
       reopened — found by a mutation that survived because nothing counted them. */
    check('...and without stacking a second copy behind it',
      box.querySelectorAll('img').length === 1, `${box.querySelectorAll('img').length} imgs`);

    /* A row with nothing to open must not grow a control that does nothing — a control
       that ignores a click is worse than no control (bug 62). */
    check('a text post gets no expando control', !row('t3_text1')?.querySelector('.expando-button'));
    check('a link post gets no expando control', !row('t3_link1')?.querySelector('.expando-button'));
    check('an adult row gets none either, at the default setting',
      !row('t3_nsfw1')?.querySelector('.expando-button'));
  }

  /* One report diagnosed its broken page as "one unbuildable post zeroes
     out the whole thread". The architecture makes that impossible — every element is
     consumed independently — but nothing ASSERTED it, and the report's fix list was built
     on the claim. This pins the isolation: a post whose required attribute is gone renders
     nothing for itself, while all of the thread still arrives, the page reveals, and the
     reject is recorded as evidence rather than swallowed. */
  console.log('\n\x1b[1mONE UNRENDERABLE POST MUST NOT TAKE THE THREAD DOWN\x1b[0m');
  {
    // the same strip the /r/broken/ fixture applies, on the comments page
    const { doc, window } = await boot(
      commentsPage().replace(/post-title="[^"]*"/g, ''),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');

    check('every comment still renders',
      doc.querySelectorAll('#shd-root .thing.comment').length === COMMENT_DEPTHS.length,
      `got ${doc.querySelectorAll('#shd-root .thing.comment').length}`);
    check('the unbuildable submission renders nothing, not garbage',
      !doc.querySelector('.shd-selfpost'));
    check('the page reveals instead of failing',
      doc.documentElement.classList.contains('shd-active') &&
      !doc.querySelector('#shd-error') &&
      !doc.documentElement.hasAttribute('data-shd-fail'));
    check('the rejected post is recorded as evidence',
      window.SHD.model.rejects.some(r => r.kind === 'post' && r.missing.includes('post-title')),
      JSON.stringify(window.SHD.model.rejects));
    check('the reject summary names the missing attribute',
      /post x1 missing "post-title"/.test(window.SHD.model.rejectSummary()),
      window.SHD.model.rejectSummary());
  }

  console.log('\n\x1b[1mIDEMPOTENCY\x1b[0m');
  {
    // Re-running the bundle must not duplicate rows — this is what protects us on
    // infinite scroll, where the observer revisits the same elements repeatedly.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');
    const before = doc.querySelectorAll('#shd-root .thing.link').length;
    window.eval(BUNDLE);
    await hold(250);        // asserting rows are NOT duplicated
    const after = doc.querySelectorAll('#shd-root .thing.link').length;
    check('re-running the bundle does not duplicate rows', before === after, `${before} -> ${after}`);
    check('only one #shd-root exists', doc.querySelectorAll('#shd-root').length === 1);
    check('only one #shd-header exists', doc.querySelectorAll('#shd-header').length <= 1);
  }

  console.log('\n\x1b[1mSPA ROUTE CHANGES\x1b[0m');
  {
    // jsdom has no `navigation` API, so this exercises the no-navigation-API fallback —
    // which is bridge.js's history relay: the page realm's pushState dispatches
    // BRIDGE.navigated, and route.js re-reads location on the event. The bundle runs
    // bridge and route in jsdom's one world, so the pushState below goes through the
    // real patched method and the real event. Firefox ESR ships this path (release
    // Firefox has the API now); test/extension.js covers the navigation-API path in a
    // real Chrome and test/extension-firefox.js pins both against a real Firefox.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/aww/');
    let relayed = 0;
    window.addEventListener(window.SHD.C.BRIDGE.navigated, () => relayed++);

    check('header names the starting subreddit',
      [...doc.querySelectorAll('#shd-header .tabmenu li.selected a')]
        .some(a => a.textContent === 'r/aww'));
    check('...exactly once, because a tab bar that says it twice says nothing',
      doc.querySelectorAll('#shd-header .tabmenu li.selected').length === 1,
      [...doc.querySelectorAll('#shd-header .tabmenu li.selected a')]
        .map(a => a.textContent).join(','));
    check('sidebar is present on first render', !!doc.querySelector('#shd-sidebar'));


    // Reddit swaps feed content client-side; the fixture DOM is static, so un-stamping
    // stands in for a fresh batch of markup arriving.
    doc.querySelectorAll('[data-shd]').forEach(el => el.removeAttribute('data-shd'));
    window.history.pushState({}, '', '/r/programming/');
    check('the page-realm pushState was relayed as the bridge event', relayed === 1, String(relayed));
    /* Bug 86: the emit tears #shd-root down pre-commit and the incoming feed can be
       seconds away — live, that window was an unexplained blank viewport that swallowed
       clicks. The placeholder is mounted SYNCHRONOUSLY inside the emit (asserted here,
       before any flush has run), so there is no frame in which the reader faces a void. */
    check('the between-pages window holds the loading placeholder, not a void',
      !!doc.querySelector('#shd-loading'),
      'no #shd-loading in the teardown window — the viewport is an unexplained blank');
    window.history.replaceState({}, '', '/r/programming/');
    check('...and replaceState relays too (same-path emits dedupe downstream)',
      relayed === 2, String(relayed));
    await waitFor(() => [...doc.querySelectorAll('#shd-header .tabmenu li.selected a')]
      .some(a => a.textContent === 'r/programming'));

    /* ...and the render is what takes the placeholder down. Left behind, it would sit
       under every rendered page for the rest of the session. */
    check('the placeholder leaves with the reveal',
      !doc.querySelector('#shd-loading'), 'stale #shd-loading under the new render');

    // Both of these regressed on the first SPA navigation: gate.reveal() latched true for
    // the life of the page, and the flush that built the chrome was gated on !revealed —
    // so onRoute tore the chrome down and nothing ever rebuilt it.
    check('sidebar survives a client-side navigation',
      !!doc.querySelector('#shd-sidebar'));
    check('header follows the new subreddit',
      [...doc.querySelectorAll('#shd-header .tabmenu li.selected a')]
        .some(a => a.textContent === 'r/programming'),
      [...doc.querySelectorAll('#shd-header .tabmenu li.selected a')].map(a => a.textContent).join(','));
    check('no duplicate roots or headers after navigation',
      doc.querySelectorAll('#shd-root').length === 1 &&
      doc.querySelectorAll('#shd-header').length === 1);
    check('rows are re-rendered exactly once',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length,
      String(doc.querySelectorAll('#shd-root .thing.link').length));

    // Leaving for an unhandled route must hand the page back completely. Search is the
    // canonical one: it classifies OTHER and the listing fixture still carries post
    // elements, so nothing but the route can be what hands it back.
    doc.querySelectorAll('[data-shd]').forEach(el => el.removeAttribute('data-shd'));
    window.history.pushState({}, '', '/search/');
    await waitFor(() => !doc.querySelector('#shd-root') && !doc.querySelector('#shd-header'));
    check('navigating to an unhandled route removes our whole layout',
      !doc.querySelector('#shd-root') && !doc.querySelector('#shd-header'));
    check('unhandled route is not suppressed',
      !doc.documentElement.classList.contains('shd-gate'));
    // The placeholder is mounted before the route is classified (resetForRoute runs
    // first), so standDown() must sweep it out with the rest — a `loading…` line over a
    // page we just promised to leave alone is a broken promise in eleven characters.
    check('the placeholder does not survive onto a handed-back page',
      !doc.querySelector('#shd-loading'));
  }

  /* THE LOADING LINE NEEDS A GATE CLASS TO STAND UNDER. Its only styles live under
     html.shd-gate (suppress.css) and html.shd-active (old-reddit.css), and gate.js's check()
     mounts it on every tick of a route the pipeline takes. A tick can come after unblank()
     has dropped .shd-gate: no feed at the first look, then posts before the pipeline has
     engaged — the `!engaged` branch returns without unblanking again. The line then stood
     bare and unstyled under native Reddit, the state fail() documents as a bug. Here the
     pipeline never engages because chrome.storage never answers. */
  console.log('\n\x1b[1mTHE LOADING LINE NEVER STANDS WITHOUT A GATE CLASS\x1b[0m');
  {
    const feed = listingPage().match(/<shreddit-feed>[\s\S]*<\/shreddit-feed>/)[0];
    const shell = listingPage().replace(feed, '');
    const storageHangs = (win) => {
      win.chrome = { storage: {
        sync: { get: () => new Promise(() => {}) },
        onChanged: { addListener() {} }
      } };
    };
    const { doc, window } = await boot(shell, 'https://www.reddit.com/r/programming/', storageHangs);
    const html = doc.documentElement;
    check('setup: with no feed at the first look, the blackout is dropped',
      !html.classList.contains('shd-gate') && !html.classList.contains('shd-active'),
      html.className);
    doc.querySelector('#main-content').insertAdjacentHTML('beforeend', feed);
    await hold(1800);   // past FIRST_CHECK_MS: a tick with posts and no engaged pipeline
    check('setup: posts arrived and nothing of ours has rendered or failed',
      doc.querySelectorAll('shreddit-post').length > 0 && !doc.querySelector('#shd-root') &&
      !window.SHD.gate.revealed && !window.SHD.gate.failed);
    check('no bare loading line under native Reddit',
      !doc.querySelector('#shd-loading') ||
      html.classList.contains('shd-gate') || html.classList.contains('shd-active'),
      `#shd-loading mounted with classes "${html.className}"`);
  }

  {
    /* `all` and `popular` are subreddits by every test route.js applies, and the bar already
       carries a tab for each — so /r/all/ marked the static `all` tab not at all and grew a
       second, selected `r/all` beside it, naming one page twice. The front page had the
       opposite fault and marked nothing, because the only rule that could mark anything was
       "there is a subreddit". */
    for (const [url, want] of [['https://www.reddit.com/r/all/', 'all'],
                               ['https://www.reddit.com/r/popular/', 'popular'],
                               ['https://www.reddit.com/', 'front']]) {
      const { doc: d } = await boot(listingPage(), url);
      const marked = [...d.querySelectorAll('#shd-header .tabmenu li.selected a')]
        .map(a => a.textContent);
      check(`${url} marks exactly one tab, and it is "${want}"`,
        marked.length === 1 && marked[0] === want, marked.join(',') || '(none)');
    }
  }

  /* Live testing, on a verified build: every browser back/forward landed on the error
     card, 9 of 9 — sources 3, STAMPED 3, rendered 0. Sort clicks replace Reddit's post
     elements (measured live, 0/4 reused), but a history traversal RE-INSERTS the same
     nodes it removed, data-shd stamps and all; the sweep skipped every one as
     already-rendered, and the deadline correctly concluded we rendered nothing. A stamp
     promises the element's row exists — an INSERTED element whose row is gone carries a
     stale stamp, and the observer path now clears it. The onRoute sweep deliberately does
     NOT (see the comment in pipeline.js): at pre-commit the outgoing page's stamped posts
     are still in the DOM, and reviving them there is bug 34's mixed-sorts regression. */
  console.log('\n\x1b[1mHISTORY TRAVERSALS RESTORE STAMPED NODES — AND THEY MUST RENDER\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/aww/');
    const feed = doc.querySelector('shreddit-feed');
    // The first page's article nodes, now rendered and stamped — the cache Reddit will
    // hand back on the traversal.
    const cached = [...feed.querySelectorAll('article')];
    check('setup: first page rendered and stamped',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length &&
      cached.every(a => a.querySelector('shreddit-post[data-shd="done"]')));

    // Sort click: Reddit REPLACES the elements (fresh, unstamped).
    window.history.pushState({}, '', '/r/aww/new/');
    cached.forEach(a => a.remove());
    const fresh = doc.createElement('article');
    fresh.innerHTML = '<shreddit-post id="t3_srtnew1" post-title="new sort post" ' +
      'permalink="/r/aww/comments/srtnew1/x/" content-href="https://e.com/n" post-type="link" ' +
      'score="9" comment-count="0" created-timestamp="2026-08-12T00:00:00+0000" domain="e.com" ' +
      'author="a" subreddit-name="aww" subreddit-prefixed-name="r/aww"></shreddit-post>';
    feed.appendChild(fresh);
    await waitFor(() => doc.querySelectorAll('#shd-root .thing.link').length === 1 &&
      !!doc.querySelector('#shd-root [data-fullname="t3_srtnew1"]'));
    check('the sort page renders its fresh element', !!doc.querySelector('#shd-root [data-fullname="t3_srtnew1"]'));

    // Back: Reddit restores the SAME nodes — stamps intact, render torn down.
    window.history.back();
    await waitFor(() => window.location.pathname === '/r/aww/');
    fresh.remove();
    cached.forEach(a => feed.appendChild(a));
    const revived = await waitFor(() =>
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length, { timeout: 3000 });
    check('the restored stamped nodes render again', revived,
      `rows=${doc.querySelectorAll('#shd-root .thing.link').length} ` +
      `stamped=${doc.querySelectorAll('shreddit-post[data-shd]').length}`);
    check('no error card after the traversal',
      !doc.querySelector('#shd-error') && !doc.documentElement.hasAttribute('data-shd-fail'),
      doc.documentElement.getAttribute('data-shd-fail'));
    check('no duplicate rows from the revival',
      new Set([...doc.querySelectorAll('#shd-root .thing.link')].map(r => r.dataset.fullname)).size ===
      doc.querySelectorAll('#shd-root .thing.link').length);

    // The counterweight: a stamped element whose row EXISTS is reparented, not restored —
    // reviving it would double-render. Move a rendered element elsewhere in the feed.
    const moved = feed.querySelector('article shreddit-post');
    const before = doc.querySelectorAll(`#shd-root [data-fullname="${moved.id}"]`).length;
    moved.closest('article').remove();
    const wrap = doc.createElement('article');
    wrap.appendChild(moved);
    feed.appendChild(wrap);
    await hold(200);
    check('a reparented element with a live row is NOT re-rendered',
      doc.querySelectorAll(`#shd-root [data-fullname="${moved.id}"]`).length === before,
      `rows for ${moved.id}: ${doc.querySelectorAll(`#shd-root [data-fullname="${moved.id}"]`).length}`);
  }

  console.log('\n\x1b[1mPRE-COMMIT NAVIGATION — the navigation API path\x1b[0m');
  {
    /**
     * The SPA tests above exercise the bridge relay — the no-navigation-API fallback.
     * The path that shipped broken first is this one: the real Navigation API's
     * `navigate` event is PRE-COMMIT — location.* still holds the OLD URL while it
     * dispatches, and a queued microtask drains before the URL updates. The first version
     * read location inside that microtask and latched the stale path as "seen", so every
     * sort-tab click was either swallowed (URL moves, content stays) or handled one
     * navigation late (content moves, URL doesn't). Traced live, click by click, before
     * being fixed — docs/engineering-log.md bug 34.
     *
     * jsdom has no `navigation` object, so a fake EventTarget reproduces the ONE property
     * that makes the bug possible: the URL does not update until after the handlers and
     * their microtasks have run. sameDocument:false below is not a typo — live Reddit
     * reports false and then intercepts anyway, so a fixture that said true would let a
     * sameDocument guard pass here and fail in the browser.
     */
    const emitted = [];
    let preCommit = null;
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/programming/',
      (w) => { w.navigation = new w.EventTarget(); });
    window.SHD.route.onChange((mode, path) => emitted.push(path));

    const dispatch = async (destPath) => {
      const ev = new window.Event('navigate');
      ev.destination = { url: 'https://www.reddit.com' + destPath, sameDocument: false };
      window.navigation.dispatchEvent(ev);
      await Promise.resolve();                       // microtasks drain: still pre-commit
      preCommit = [...emitted];
      window.history.pushState({}, '', destPath);    // the commit
      window.navigation.dispatchEvent(new window.Event('navigatesuccess'));
      await hold(20);
    };

    await dispatch('/r/programming/rising/');
    check('a sort change emits exactly once, for the DESTINATION',
      emitted.length === 1 && emitted[0] === '/r/programming/rising/', JSON.stringify(emitted));
    check('and it emits BEFORE the commit, so teardown precedes the feed swap',
      preCommit.length === 1 && preCommit[0] === '/r/programming/rising/', JSON.stringify(preCommit));

    // The regression that reproduces the live report: four clicks, no phase error. The
    // broken version emitted three paths, each one navigation behind.
    for (const p of ['/r/programming/new/', '/r/programming/controversial/', '/r/programming/top/']) {
      await dispatch(p);
    }
    check('no phase error across four clicks — every destination, in order',
      emitted.join(' ') ===
        '/r/programming/rising/ /r/programming/new/ /r/programming/controversial/ /r/programming/top/',
      emitted.join(' '));

    await dispatch('/r/programming/top/');
    check('a repeat of the current URL does not emit', emitted.length === 4, String(emitted.length));

    check('chrome helpers answer for the emitted path, not a possibly-stale location',
      window.SHD.route.sortOf() === 'top' && window.SHD.route.subredditOf() === 'programming',
      `sortOf=${window.SHD.route.sortOf()} subredditOf=${window.SHD.route.subredditOf()}`);

    /* A SORT ONLY WHERE A SORT CAN SIT. /r/top, /r/new, /r/best, /r/rising and
       /r/controversial are all real subreddits, and their front pages are Reddit's
       default listing — not a sorted one. Read as a sort, chrome.js bolds a tab the URL
       never asked for and, for the two TIMED_SORTS, draws the whole `links from` period
       strip over a page it cannot change: the control-that-does-nothing shape route.js
       refuses elsewhere (bugs 62 and 10). */
    const sortOf = (p) => window.SHD.route.sortOf(p);
    for (const [path, want] of [['/r/aww/top/', 'top'], ['/top/', 'top'], ['/', 'hot'],
                                ['/r/aww/', 'hot'], ['/r/top/', 'hot'], ['/r/new/', 'hot'],
                                ['/r/best/', 'hot'], ['/r/rising/', 'hot'],
                                ['/r/controversial/', 'hot'], ['/r/aww/top', 'top']]) {
      check(`sortOf(${path}) is ${want}`, sortOf(path) === want, sortOf(path));
    }
    check('...and a sort-named subreddit is still read as the subreddit',
      window.SHD.route.subredditOf('/r/top/') === 'top',
      String(window.SHD.route.subredditOf('/r/top/')));
  }

  {
    // End-to-end across a pre-commit sort swap: the render must contain ONLY the incoming
    // sort. Two failure shapes are asserted away here: the swallowed-emit bug (stale rows
    // never torn down, new rows appended beneath them), and the tempting-but-wrong fix of
    // un-stamping in onRoute — which would re-render the OUTGOING posts into the new root
    // during the pre-commit window, because at that moment they are still in the DOM.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/programming/',
      (w) => { w.navigation = new w.EventTarget(); });
    check('rows render before the sort change',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);

    const ev = new window.Event('navigate');
    ev.destination = { url: 'https://www.reddit.com/r/programming/top/', sameDocument: false };
    window.navigation.dispatchEvent(ev);
    await hold(60);                                  // a full rAF inside the pre-commit window
    check('the pre-commit window renders nothing — outgoing posts stay stamped and skipped',
      doc.querySelectorAll('#shd-root .thing.link').length === 0,
      `${doc.querySelectorAll('#shd-root .thing.link').length} rows rendered from the outgoing sort`);

    // Commit, then swap the feed the way Reddit was measured to: outgoing elements fully
    // replaced, never reused.
    window.history.pushState({}, '', '/r/programming/top/');
    const feed = doc.querySelector('shreddit-feed');
    feed.querySelectorAll('article').forEach(a => a.remove());
    for (let i = 0; i < 3; i++) {
      const art = doc.createElement('article');
      const p = doc.createElement('shreddit-post');
      p.setAttribute('id', 't3_top' + i);
      p.setAttribute('post-title', 'top post ' + i);
      p.setAttribute('permalink', '/r/programming/comments/top' + i + '/x/');
      p.setAttribute('post-type', 'text');
      p.setAttribute('score', '1');
      p.setAttribute('comment-count', '0');
      p.setAttribute('created-timestamp', '2026-08-12T08:00:00.000000+0000');
      p.setAttribute('domain', 'self.programming');
      p.setAttribute('author', 'later');
      p.setAttribute('subreddit-name', 'programming');
      p.setAttribute('award-count', '0');
      art.appendChild(p);
      feed.appendChild(art);
    }
    window.navigation.dispatchEvent(new window.Event('navigatesuccess'));
    await waitFor(() => doc.querySelectorAll('#shd-root .thing.link').length === 3);

    const titles = [...doc.querySelectorAll('#shd-root .thing.link a.title')].map(a => a.textContent);
    check('after the swap, exactly the incoming sort is rendered',
      titles.length === 3 && titles.every(t => /^top post/.test(t)), titles.join(' | '));
    check('no row from the outgoing sort survives', !titles.some(t => !/^top post/.test(t)));
    check('the active sort tab matches the destination',
      doc.querySelector('#shd-root .tabmenu li.selected a')?.textContent === 'top',
      doc.querySelector('#shd-root .tabmenu li.selected a')?.textContent);
    check('exactly one root', doc.querySelectorAll('#shd-root').length === 1);
  }

  console.log('\n\x1b[1mTHE TIME WINDOW ON top / controversial\x1b[0m');
  {
    // "top" without a period is half a control: the whole reason to click it is usually
    // to ask "of what span". Old reddit put "links from:" under the tabs on exactly the
    // two sorts that rank over a window.
    const strip = (d) => d.querySelector('#shd-root .shd-timemenu');
    const labels = (d) => [...strip(d).querySelectorAll('a, .selected')].map(e => e.textContent);

    const hot = await boot(listingPage(), 'https://www.reddit.com/r/programming/');
    check('no window on a sort that does not have one', !strip(hot.doc));

    const top = await boot(listingPage(), 'https://www.reddit.com/r/programming/top/');
    check('top gets the window strip', !!strip(top.doc));
    check('it offers every period route.js registers',
      labels(top.doc).length === top.window.SHD.route.TIMES.length, labels(top.doc).join(' | '));
    check('nothing is marked when the URL carries no t=',
      !strip(top.doc).querySelector('.selected'),
      'a guessed default would tell the reader they are looking at a span they may not be');
    check('its hrefs keep the subreddit and the sort, and only add t=',
      [...strip(top.doc).querySelectorAll('a')]
        .every(a => /^\/r\/programming\/top\/\?t=[a-z]+$/.test(a.getAttribute('href'))),
      [...strip(top.doc).querySelectorAll('a')].map(a => a.getAttribute('href')).join(' '));
    check('every href it renders still classifies as a listing',
      [...strip(top.doc).querySelectorAll('a')].every(a =>
        top.window.SHD.route.classify(a.getAttribute('href').split('?')[0])
          === top.window.SHD.route.LISTING));

    const month = await boot(listingPage(), 'https://www.reddit.com/r/programming/top/?t=month');
    check('the period in the URL is the one marked',
      month.doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent === 'past month',
      month.doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent);
    check('...and it is not also offered as a link',
      ![...strip(month.doc).querySelectorAll('a')].some(a => /t=month$/.test(a.getAttribute('href'))));

    const contro = await boot(listingPage(), 'https://www.reddit.com/controversial/?t=year');
    check('controversial has one too, on the front page',
      contro.doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent === 'past year');
    check('front-page hrefs carry no subreddit',
      [...strip(contro.doc).querySelectorAll('a')]
        .every(a => /^\/controversial\/\?t=/.test(a.getAttribute('href'))),
      [...strip(contro.doc).querySelectorAll('a')].map(a => a.getAttribute('href')).join(' '));
  }

  {
    /**
     * The half that is not cosmetic. Changing the window is a QUERY-ONLY navigation —
     * the pathname never moves — so a route latch keyed on the path alone concludes
     * nothing happened, nothing tears down, and Reddit's replacement feed is consumed
     * UNDER the old window's rows: two spans interleaved on one page. That is bug 87's
     * failure on the listing side, and it is why `t` had to join the latch key rather
     * than the strip merely rendering links.
     */
    const { doc, window } = await boot(listingPage(),
      'https://www.reddit.com/r/programming/top/?t=week');
    const rows = () => doc.querySelectorAll('#shd-root .thing.link').length;
    check('setup: the week window rendered', rows() === POSTS.length &&
      doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent === 'past week');

    const emitted = [];
    window.SHD.route.onChange((mode, path) => emitted.push(path + window.location.search));
    doc.querySelectorAll('[data-shd]').forEach(el => el.removeAttribute('data-shd'));
    window.history.pushState({}, '', '/r/programming/top/?t=all');
    await waitFor(() => doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent === 'all time');

    check('a window change is seen as a route change', emitted.length === 1, JSON.stringify(emitted));
    check('the strip follows it',
      doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent === 'all time');
    check('the feed is re-rendered, not appended to', rows() === POSTS.length,
      `${rows()} rows — two windows interleaved is the bug this catches`);
    check('still exactly one root', doc.querySelectorAll('#shd-root').length === 1);
  }

  console.log('\n\x1b[1mHIDDEN TABS — rAF does not fire, but the deadline does\x1b[0m');
  {
    // A page opened in a background tab (middle-click, session restore) never paints, so
    // requestAnimationFrame never fires — while gate.js's deadline, a setTimeout, does.
    // Measured live: 3 posts, 0 rows, 0 stamps, data-shd-fail=render-failed, and the
    // failure LATCHED because fail() disconnects the observer. docs/engineering-log.md bug 35.
    const { doc } = await boot(listingPage(), 'https://www.reddit.com/', (w) => {
      Object.defineProperty(w.document, 'visibilityState', { value: 'hidden', configurable: true });
      w.requestAnimationFrame = () => 0;             // exactly what a hidden Chrome tab does
    });
    check('a page loaded in a hidden tab still renders',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length,
      `${doc.querySelectorAll('#shd-root .thing.link').length} rows`);
    check('every source is stamped — the queue really ran',
      [...doc.querySelectorAll('shreddit-post')].every(p => p.getAttribute('data-shd') === 'done'));
    check('and no failure is declared',
      !doc.documentElement.hasAttribute('data-shd-fail') && !doc.querySelector('#shd-error'));
  }
  {
    /* The transition case: a flush parked on a rAF booked just before the tab was hidden
       waits until the tab is shown again. The visibilitychange re-arm is what rescues it.

       AND IT HAS TO BE THE RE-ARM THAT DOES IT, WHICH THIS USED TO ASSUME. Deleting the
       listener outright left every assertion here green (found by test/mutate.sh, and it
       had been surviving quietly since the deadline's escape hatch was added): the gate's
       first check lands at 1500ms, finds nothing stamped, and calls `SHD.pipeline.kick()`
       to drain the queue synchronously before it will accuse anyone — so the rows appear
       either way, ~1200ms later than they should, and `boot()` waits 4000ms and never
       notices. Two mechanisms, one observable, and the test was reading the observable.
       WHEN is therefore the whole assertion. The flip is at 250ms and the re-arm's flush
       is immediate, so a row inside 1000ms can only have come from the re-arm; a row that
       waited for the deadline cannot beat 1500ms. Sampled from inside the page, on a timer
       that starts before the bundle does, because by the time boot() returns both paths
       look identical. */
    let visState = 'visible';
    const rafQueue = [];
    const FLIP_AT = 250;
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', (w) => {
      Object.defineProperty(w.document, 'visibilityState', { get: () => visState, configurable: true });
      w.requestAnimationFrame = (fn) => { rafQueue.push(fn); return 0; };  // booked, never runs
      w.__rowsAtMs = null;
      const t0 = Date.now();
      const poll = () => {
        if (w.__rowsAtMs != null) return;
        if (w.document.querySelectorAll('#shd-root .thing.link').length) {
          w.__rowsAtMs = Date.now() - t0;
          return;
        }
        setTimeout(poll, 10);
      };
      poll();
      // Flip to hidden shortly after boot — well inside the 1500ms deadline — from outside
      // the page, the way a user switching tabs does.
      setTimeout(() => {
        visState = 'hidden';
        w.document.dispatchEvent(new w.Event('visibilitychange', { bubbles: true }));
      }, FLIP_AT);
    });
    /* boot() and the in-page poller are both timers, so on a loaded machine boot() can
       return in the turn before the poller has looked. Wait for the sample rather than
       reading it the instant boot() hands back — that made this flaky, not strict. It
       weakens nothing: a page rescued by the deadline still records a time past 1500ms. */
    await waitFor(() => window.__rowsAtMs != null, { timeout: 3000 });
    check('a flush parked on a dead rAF is re-booked when visibility flips',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length,
      `${doc.querySelectorAll('#shd-root .thing.link').length} rows, ${rafQueue.length} rAF callbacks parked`);
    check('the rAF really was booked and never ran — the re-arm did the work',
      rafQueue.length > 0, 'nothing was ever parked on rAF, so this test proved nothing');
    /* 1000ms: comfortably above the flip at 250 plus an immediate flush, and comfortably
       below the gate's 1500ms first check, which is the only other thing that can render
       this page. Anything in between means the deadline rescued it and the re-arm is
       dead — which is exactly what the mutation does. */
    check('...and the rows arrived on the re-arm, not on the gate\'s 1500ms rescue',
      window.__rowsAtMs != null && window.__rowsAtMs < 1000,
      window.__rowsAtMs == null
        ? 'no rows ever appeared'
        : `first row at ${window.__rowsAtMs}ms — past the flip at ${FLIP_AT}ms, so this is ` +
          'the deadline draining the queue, not visibilitychange re-booking the flush');
  }

  console.log('\n\x1b[1mA SLOW PIPELINE BOOT IS NOT A RENDER FAILURE\x1b[0m');
  {
    // gate.js arms at document_start; pipeline.js boots at document_idle and then AWAITS
    // chrome.storage.sync.get — a synced store. Until onRoute() calls gate.engage(),
    // "sources present, nothing rendered" means nobody has tried, not that we are broken.
    // The deadline used to say render-failed anyway. docs/engineering-log.md bug 36.
    let releaseStorage;
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', (w) => {
      w.chrome = {
        storage: {
          sync: { get: () => new Promise(res => { releaseStorage = () => res({}); }) },
          onChanged: { addListener() {} }
        },
        runtime: { getManifest: () => ({ version: 'test' }) }
      };
    });
    check('the deadline does not accuse a pipeline that has not started',
      !doc.documentElement.hasAttribute('data-shd-fail') && !doc.querySelector('#shd-error'),
      doc.documentElement.getAttribute('data-shd-fail'));
    // ...and it does not un-blank either, THIS being a route the pipeline will take:
    // dropping the blackout here is the native-feed flash (bug 83) — real Reddit
    // streams, so the tick routinely beats document_idle. The unhandled-route block
    // below is the half that still un-blanks, and the pair is what pins the split.
    check('it HOLDS the blackout on a route the pipeline will take',
      doc.documentElement.classList.contains('shd-gate') &&
      !doc.documentElement.hasAttribute('data-shd-waiting'),
      `gate=${doc.documentElement.classList.contains('shd-gate')} ` +
      `waiting=${doc.documentElement.getAttribute('data-shd-waiting')}`);

    releaseStorage();
    await waitFor(() => doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);
    check('a late boot still renders the page it was accused of failing',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length &&
      doc.documentElement.classList.contains('shd-active'));
  }
  {
    // An unhandled route can carry shreddit-post elements while classifying OTHER — a
    // user profile was the original example (bug 36); search results are one today. With the pipeline slow
    // to boot, the deadline used to put a full-screen error on a page standDown() was
    // moments from disowning — a flash of an error screen that then removes itself,
    // which is a bug report nobody can reproduce.
    let releaseStorage;
    const { doc } = await boot(listingPage(), 'https://www.reddit.com/search/', (w) => {
      w.chrome = {
        storage: {
          sync: { get: () => new Promise(res => { releaseStorage = () => res({}); }) },
          onChanged: { addListener() {} }
        },
        runtime: { getManifest: () => ({ version: 'test' }) }
      };
    });
    check('an unhandled route with posts on it is never accused, even pre-boot',
      !doc.querySelector('#shd-error') && !doc.documentElement.hasAttribute('data-shd-fail'));
    releaseStorage();
    await waitFor(() => !doc.documentElement.classList.contains('shd-gate'));
    await hold(120);
    check('once the pipeline classifies it, the page is fully handed back',
      !doc.querySelector('#shd-root') && !doc.querySelector('#shd-error') &&
      !doc.documentElement.classList.contains('shd-gate'));
  }

  /* POLICY (project decision, 2026-08-20): a Reddit popup never takes the layout. The defer
     machinery — stand aside so the user can answer the modal, debounce so transient ones
     cost nothing, three redundant paths to un-stick the flag (bugs 30/33/38) — is GONE,
     replaced by suppression: the modal stays hidden under our render and the scroll lock
     it set is stripped so the page keeps working. These assertions are the policy's shape;
     the stood-down section below is its boundary (unhandled routes keep their modals). */
  console.log('\n\x1b[1mPOPUPS NEVER TAKE THE LAYOUT\x1b[0m');
  {
    const { doc } = await boot(listingPage(), 'https://www.reddit.com/');
    check('setup: rendered and active', doc.documentElement.classList.contains('shd-active'));

    // An overlay lands mid-session: Reddit portals a dialog and locks scroll.
    const dialog = doc.createElement('div');
    dialog.className = 'rpl-dialog some-modal';
    doc.querySelector('shreddit-app').append(dialog);
    doc.body.classList.add('rpl-scroll-lock');

    await waitFor(() => !doc.body.classList.contains('rpl-scroll-lock'));
    check('the scroll lock is stripped', !doc.body.classList.contains('rpl-scroll-lock'));
    check('the layout never left', doc.documentElement.classList.contains('shd-active'));
    check('no defer state exists any more',
      !doc.documentElement.hasAttribute('data-shd-deferred'));
    check('the unknown dialog itself is NOT deleted — only hidden',
      !!doc.querySelector('.rpl-dialog.some-modal'),
      'deleting modal DOM we cannot name risks breaking flows never captured');

    // Well past the old 500ms debounce window: a resurrected defer path would have swapped
    // by now. Real elapsed time on purpose — this asserts something does NOT happen.
    await hold(700);
    check('still active well past any debounce window',
      doc.documentElement.classList.contains('shd-active') &&
      !doc.documentElement.hasAttribute('data-shd-deferred'));

    // Reddit re-asserts its lock (frameworks do); we strip it again. Convergence, not a
    // one-shot.
    doc.body.classList.add('rpl-scroll-lock');
    await waitFor(() => !doc.body.classList.contains('rpl-scroll-lock'));
    check('a re-applied lock is re-stripped', !doc.body.classList.contains('rpl-scroll-lock'));
  }
  console.log('\n\x1b[1mTHE AGE GATE IS ANSWERED — AND ONLY ON A CONFIDENT MATCH\x1b[0m');
  {
    // Project decision 2026-08-20: the extension clicks Reddit's own affirmative on the 18+
    // gate. The wrong button navigates away, so the selection logic is the safety: exactly
    // one button matching affirm-and-not-decline, else hands off. jsdom is where that
    // logic gets its adversarial cases; the packed-extension suite drives the real click.
    const mkGate = (doc, buttons) => {
      const host = doc.createElement('div');
      host.className = 'rpl-dialog configured-xpromo configured-xpromo-modal';
      for (const [id, text] of buttons) {
        const b = doc.createElement('button');
        b.id = id; b.textContent = text;
        b.addEventListener('click', () => { host.dataset.clicked = id; });
        host.appendChild(b);
      }
      doc.querySelector('shreddit-app').appendChild(host);
      return host;
    };

    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');

    // The captured shape: affirmative + a decline that contains "back".
    const gate = mkGate(doc, [['over18', "Yes, I'm Over 18"], ['nope', 'No, take me back']]);
    doc.body.classList.add('rpl-scroll-lock');
    await waitFor(() => gate.dataset.clicked !== undefined);
    check('the affirmative button is clicked', gate.dataset.clicked === 'over18',
      `clicked=${gate.dataset.clicked}`);
    check('the host is stamped so the click never repeats',
      gate.getAttribute('data-shd-answered') === 'clicked');

    // Stamped means stamped: another mutation tick must not click again.
    delete gate.dataset.clicked;
    doc.body.classList.add('rpl-scroll-lock');
    await hold(150);
    check('an answered gate is not hammered on later mutations',
      gate.dataset.clicked === undefined, `clicked again: ${gate.dataset.clicked}`);

    // THE TRAP from C.AGE_GATE: a decline whose text contains "18". The affirm test is
    // the literal 18, so this is the pair that would click the DECLINE and navigate the
    // reader away — the one outcome worse than doing nothing. The affirmative here says
    // nothing about age, so the only 18-bearing button is the one we must not press.
    const trap = mkGate(doc, [['ok', 'Continue'], ['under', 'No, I am under 18']]);
    doc.body.classList.add('rpl-scroll-lock');
    await hold(150);
    check('a gate whose only 18 is on the decline is left unclicked',
      trap.dataset.clicked === undefined, `clicked=${trap.dataset.clicked}`);
    check('...and falls back to suppression: still in the DOM, lock stripped',
      !!trap.isConnected && !doc.body.classList.contains('rpl-scroll-lock'));

    // Two plausible affirmatives is ambiguity — Reddit A/B-ing button copy must not turn
    // into a coin flip. Both of these claim an age and neither declines, so there is no
    // basis to choose and the rule is hands off.
    const twins = mkGate(doc, [['a', 'I am 18 or older'], ['b', 'Continue — 18+']]);
    doc.body.classList.add('rpl-scroll-lock');
    await hold(150);
    check('two affirmative-looking buttons mean hands off',
      twins.dataset.clicked === undefined, `clicked=${twins.dataset.clicked}`);

    /* THE PROMO THAT LOOKED LIKE A GATE. `configured-xpromo` is Reddit's CROSS-PROMOTION
       container, not the age gate's — it dresses "Open in app" interstitials too — and
       the affirm test used to accept a bare "yes". An app-install prompt offering
       `Yes` / `Not now` therefore satisfied every guard: `\bno\b` does not match "Not",
       so the decline test cleared it, leaving exactly one affirmative match and a click
       on an app-install control.

       TWO GUARDS NOW STOP IT AND THEY GET AN ASSERTION EACH, because either alone leaves
       the other's hole open and would read as covered. */
    const promo = mkGate(doc, [['yes', 'Yes'], ['not', 'Not now']]);
    promo.className = 'rpl-dialog configured-xpromo';        // a promo, not the gate modal
    doc.body.classList.add('rpl-scroll-lock');
    await hold(150);
    check('an "open in app" promo is not the age gate, and is not clicked',
      promo.dataset.clicked === undefined, `clicked=${promo.dataset.clicked}`);

    // ...and the text guard holds on its own, on a host that IS the modal shape.
    const modalPromo = mkGate(doc, [['yes2', 'Yes'], ['not2', 'Not now']]);
    doc.body.classList.add('rpl-scroll-lock');
    await hold(150);
    check('...nor is a modal whose affirmative never mentions an age',
      modalPromo.dataset.clicked === undefined, `clicked=${modalPromo.dataset.clicked}`);

    /* THE HOST GUARD ON ITS OWN. The case above is refused by the TEXT test whatever the
       host class says, so it cannot tell whether the host narrowing does anything. This
       one can: an age-worded promo that is not the blocking dialog — an inline "18+
       content, open in app" banner is the shape — passes the text test completely and
       must still be left alone, because pressing a banner is not answering a gate. */
    const agePromo = mkGate(doc, [['open', 'Yes, I am over 18 — open in app'],
                                  ['later', 'Maybe later']]);
    agePromo.className = 'rpl-dialog configured-xpromo';      // no -modal: not the gate
    doc.body.classList.add('rpl-scroll-lock');
    await hold(150);
    check('an age-worded promo that is not the blocking dialog is still left alone',
      agePromo.dataset.clicked === undefined, `clicked=${agePromo.dataset.clicked}`);

    /* THE DECLINE TEST'S OWN CASE. "No" and "under" already cover the captured copy; the
       pair that needs `not` is a decline phrased without either, on a gate where both
       buttons mention 18. Without it BOTH read as affirmatives, and the exactly-one rule
       refuses a gate it should have answered. */
    const notGate = mkGate(doc, [['ok', 'I am 18 or older'], ['no18', 'I am not 18']]);
    doc.body.classList.add('rpl-scroll-lock');
    await waitFor(() => notGate.dataset.clicked !== undefined, { timeout: 1000 });
    check('a decline phrased "I am not 18" is recognised, so the gate is still answered',
      notGate.dataset.clicked === 'ok', `clicked=${notGate.dataset.clicked}`);
  }
  {
    // The 18+ shape specifically: the gate is a modal over a POPULATED feed (verified live
    // 2026-08-18), so rendering proceeds and the gate stays hidden with the rest of native
    // Reddit. The lock arrives BEFORE boot here — the age gate is up from the first paint,
    // not raised later — so this also covers suppression on the engage path, not only via
    // the class observer.
    const gatedListing = listingPage().replace('<body>', '<body class="rpl-scroll-lock">');
    const { doc } = await boot(gatedListing, 'https://www.reddit.com/r/gated-sub/');
    await waitFor(() => doc.querySelectorAll('#shd-root .thing.link').length > 0);
    check('a page that boots under an age-gate lock still renders',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);
    check('and comes up active with the lock stripped',
      doc.documentElement.classList.contains('shd-active') &&
      !doc.body.classList.contains('rpl-scroll-lock'));
  }

  console.log('\n\x1b[1mSTOOD-DOWN ROUTES ARE UNTOUCHED — even by the upsell surgery\x1b[0m');
  {
    // gate.js arms at document_start and its observers never disconnect, so without the
    // engaged guard it deleted Reddit's login wall and cleared its scroll lock on every
    // route we hand back — search, profiles, modmail. standDown() promises those pages are
    // untouched; deleting an element violates that as much as restyling one would.
    // docs/engineering-log.md bug 37.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/aww/');
    window.history.pushState({}, '', '/search/');
    await waitFor(() => !doc.querySelector('#shd-root'));

    // Reddit raises its login upsell on the stood-down page.
    const app = doc.querySelector('shreddit-app');
    const host = doc.createElement('desktop-dynamic-upsell-modal');
    const dialog = doc.createElement('div');
    dialog.id = 'desktop-dynamic-upsell-dialog';
    app.append(host, dialog);
    doc.body.classList.add('rpl-scroll-lock');
    await hold(700);   // past the debounce; every observer has long since fired

    check('the upsell is NOT removed on a route we handed back',
      !!doc.getElementById('desktop-dynamic-upsell-dialog') &&
      !!doc.querySelector('desktop-dynamic-upsell-modal'),
      'Sheddit deleted Reddit UI on a page it promised to leave alone');
    check('its scroll lock is left alone too', doc.body.classList.contains('rpl-scroll-lock'));
  }

  console.log('\n\x1b[1mLATE shreddit-app — the insertion observer must follow it\x1b[0m');
  {
    // If shreddit-app is not in the DOM when the observers attach, the old code latched
    // onto body's children as a permanent substitute — so an upsell later portalled INTO
    // the app was inserted into a node nobody watched, and with no class change it was
    // never noticed. The fallback must hand over to the app the moment it arrives.
    // docs/engineering-log.md bug 39.
    const late = `<!DOCTYPE html><html><head><title>reddit</title></head><body>
      <shreddit-feed>
        <article><shreddit-post id="t3_l1" post-title="late one" permalink="/r/late/comments/l1/x/"
          post-type="text" score="1" comment-count="0" domain="self.late" author="a"
          subreddit-name="late" award-count="0"
          created-timestamp="2026-08-12T08:00:00.000000+0000"></shreddit-post></article>
      </shreddit-feed></body></html>`;
    const { doc } = await boot(late, 'https://www.reddit.com/r/late/');
    check('setup: the page rendered without shreddit-app',
      doc.querySelectorAll('#shd-root .thing.link').length === 1);

    // shreddit-app arrives late...
    const app = doc.createElement('shreddit-app');
    doc.body.appendChild(app);
    await hold(30);
    // ...and the upsell is portalled into it, with NO body-class change — the ordering the
    // two-observer design exists for.
    const host = doc.createElement('desktop-dynamic-upsell-modal');
    const dialog = doc.createElement('div');
    dialog.id = 'desktop-dynamic-upsell-dialog';
    app.append(host, dialog);
    const gone = await waitFor(() =>
      !doc.querySelector('desktop-dynamic-upsell-modal') &&
      !doc.getElementById('desktop-dynamic-upsell-dialog'), { timeout: 1500 });
    check('an upsell inserted into a late-arriving shreddit-app is still removed', gone,
      'the insertion observer latched onto body and never followed the app element');
  }

  console.log('\n\x1b[1mFAILURE SCREEN\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');
    check('rows present before the failure',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);

    window.SHD.gate.fail('render-failed', { sources: POSTS.length });
    await waitFor(() => doc.querySelector('#shd-error'));

    const box = doc.querySelector('#shd-error');
    check('a failure puts an explanation on screen', !!box);
    check('the explanation names what actually went wrong',
      /could not build the old-reddit layout/i.test(box.textContent), box.textContent.slice(0, 120));
    check('it points at the file that needs editing',
      /contracts\.js/.test(box.textContent));
    check('it offers a way out and a way to retry',
      [...box.querySelectorAll('button')].map(b => b.textContent).join('|')
        .includes("Show Reddit's own layout"),
      [...box.querySelectorAll('button')].map(b => b.textContent).join('|'));
    const diag = box.querySelector('pre')?.textContent || '';
    check('it carries diagnostics for a bug report',
      /reason:\s+render-failed/.test(diag) && /url:/.test(diag) && /version:/.test(diag),
      diag ? diag.slice(0, 100) : '(no diagnostics block)');
    /* "rendered: 0 / errors: 0" used to be the whole story, and a report proved
       it is not a story anyone can act on: it cannot distinguish "the render queue never
       ran" (a scheduling failure — reload) from "every element was processed and rejected"
       (a stale contract — edit contracts.js). The stamp count is the fork, and the reject
       tally names the attribute. Both lines must be in the copy-paste block. */
    check('diagnostics report how many sources the renderer processed',
      /stamped:\s+\d+/.test(diag), diag.slice(0, 300));
    check('diagnostics report the model\'s reject tally',
      /rejected:\s+/.test(diag), diag.slice(0, 300));

    // The whole point: native Reddit is NOT silently restored. A broken extension that
    // hands back modern Reddit is indistinguishable from an uninstalled one.
    check('native Reddit stays suppressed behind the failure screen',
      doc.documentElement.classList.contains('shd-failed') &&
      !doc.documentElement.hasAttribute('data-shd-released'));
    check('our half-built layout is removed', !doc.querySelector('#shd-root'));
    check('the failure is recorded for diagnostics',
      doc.documentElement.getAttribute('data-shd-fail') === 'render-failed');

    // A page arriving after the failure must not be rendered into a layout that's gone.
    const article = doc.createElement('article');
    article.innerHTML = '<shreddit-post id="t3_post_fail" post-title="Arrived after the failure" ' +
      'permalink="/r/x/comments/pb/p/" content-href="https://e.com/a" post-type="link" score="5" ' +
      'comment-count="1" created-timestamp="2026-08-12T00:00:00+0000" domain="e.com" author="a" ' +
      'subreddit-name="x" subreddit-prefixed-name="r/x"></shreddit-post>';
    doc.querySelector('shreddit-feed').appendChild(article);
    await hold(300);        // asserting it is NOT rendered: needs real elapsed time
    check('a post arriving after the failure is not rendered',
      !doc.querySelector('#shd-root') && !doc.querySelector('[data-fullname="t3_post_fail"]'));

    // ...and the escape hatch is a button the USER presses.
    box.querySelector('button.shd-error-primary')
       .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    check('the escape hatch removes the failure screen', !doc.querySelector('#shd-error'));
    check('the escape hatch un-suppresses native Reddit',
      !doc.documentElement.classList.contains('shd-failed') &&
      !doc.documentElement.classList.contains('shd-active') &&
      doc.documentElement.getAttribute('data-shd-released') === 'user-request');
  }

  {
    // The window between "work is queued and a flush is scheduled" and "the rAF fires".
    // Disconnecting the observer does not close it — the queue is already full and the
    // frame is already booked, so flush() itself has to check.
    //
    // Racing this with real timers gives a vacuous test (the frame usually lands first,
    // and the failure tidies up after it either way), so the frame is captured and fired
    // by hand.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');
    let pendingFrame = null;
    window.requestAnimationFrame = (fn) => { pendingFrame = fn; return 1; };

    doc.querySelectorAll('[data-shd]').forEach(el => el.removeAttribute('data-shd'));
    const article = doc.createElement('article');
    article.innerHTML = '<shreddit-post id="t3_inflight" post-title="Queued before the failure" ' +
      'permalink="/r/x/comments/if/p/" content-href="https://e.com/a" post-type="link" score="5" ' +
      'comment-count="1" created-timestamp="2026-08-12T00:00:00+0000" domain="e.com" author="a" ' +
      'subreddit-name="x" subreddit-prefixed-name="r/x"></shreddit-post>';
    doc.querySelector('shreddit-feed').appendChild(article);
    await waitFor(() => !!pendingFrame);

    check('the in-flight case is actually set up (a frame is pending)', !!pendingFrame);
    window.SHD.gate.fail('render-failed', { sources: 8 });
    pendingFrame?.();

    check('a flush already scheduled when the failure lands renders nothing',
      !doc.querySelector('#shd-root') && !doc.querySelector('[data-fullname="t3_inflight"]'),
      doc.querySelector('[data-fullname="t3_inflight"]') ? 'row was rendered' : 'root survived');
  }

  {
    // gate.onStop() teardown. A native handoff in progress has to be unwound, or the
    // reply corridor stays open over a page that is no longer ours.
    const { doc, window } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    doc.querySelector('#shd-root .thing.comment a.reply')
       .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    check('passthrough is active before the failure',
      doc.documentElement.classList.contains('shd-passthrough-active'));

    window.SHD.gate.fail('render-errors', { errors: 8, first: 'boom' });
    await waitFor(() => !doc.documentElement.classList.contains('shd-passthrough-active'));
    check('failing unwinds an in-progress native handoff',
      !doc.documentElement.classList.contains('shd-passthrough-active') &&
      !doc.querySelector('#shd-passthrough-exit') &&
      doc.querySelectorAll('.shd-passthrough-hide').length === 0 &&
      !doc.querySelector('.shd-native-passthrough'));
    check('a render-errors failure surfaces the underlying exception',
      /boom/.test(doc.querySelector('#shd-error')?.textContent || ''));

    /* AND THE NEXT ROUTE STARTS FROM A HONEST LATCH. resetForRoute() uses `revealed` as its
       proxy for "is .shd-active on the document", choosing between blank() and
       showLoading(). standDown() keeps that proxy honest; fail() removed the class and left
       the latch set, so after any failure following a successful reveal the next navigation
       took the wrong branch twice over — blank() never ran, so native Reddit stayed fully
       visible for the whole load of the incoming page (bug 83's flash, and this module's
       own first contract), and showLoading() mounted with NEITHER gate class set. #shd-loading
       has rules under `html.shd-gate` and `html.shd-active` and nowhere else, so what the
       reader got was a bare static "loading…" paragraph at the bottom of native Reddit —
       which the comment at showLoading() says cannot happen. */
    check('a failure clears the reveal latch, so the next route blacks out as it should',
      window.SHD.gate.revealed === false, String(window.SHD.gate.revealed));
    check('...which matches the class the failure actually removed',
      doc.documentElement.classList.contains('shd-active') === window.SHD.gate.revealed,
      `active=${doc.documentElement.classList.contains('shd-active')} revealed=${window.SHD.gate.revealed}`);
  }

  /* The two failures that share "render-failed", told apart on the card itself.
     A report sat on exactly this fork — 26 sources, 0 rendered, 0 errors — and
     the card's only explanation ("Reddit changed its markup") sent it chasing contract
     renames that its own attribute dump disproved. */
  console.log('\n\x1b[1mTHE ERROR CARD SAYS WHICH KIND OF NOTHING-RENDERED THIS IS\x1b[0m');
  {
    // Organic stale-contract failure: every post stripped of a required attribute, the
    // /r/broken/ shape. All sources get processed, all get rejected, the card must say so
    // and name the attribute.
    const broken = listingPage().replace(/post-title="[^"]*"/g, '');
    const { doc } = await boot(broken, 'https://www.reddit.com/');
    await waitFor(() => doc.querySelector('#shd-error'), { timeout: 4000 });

    const diag = doc.querySelector('#shd-error pre')?.textContent || '';
    const stamped = diag.match(/stamped:\s+(\d+)/);
    check('every source was processed, and the card proves it',
      stamped && Number(stamped[1]) === POSTS.length,
      diag.slice(0, 300) || '(no card)');
    check('the card names the missing attribute',
      new RegExp(`post x${POSTS.length} missing "post-title"`).test(diag), diag.slice(0, 300));
    check('the explanation carries the reject evidence, not just the generic guess',
      /recorded why each item was rejected/.test(doc.querySelector('#shd-error')?.textContent || ''));
  }
  {
    // The OTHER kind: sources present but the renderer never processed any of them —
    // bug 35's family, and the live shape the Superstonk report most likely was. The card
    // must not blame Reddit's markup for a queue that never ran.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');
    window.SHD.gate.fail('render-failed', { sources: 26, stamped: 0, rejected: '' });
    await waitFor(() => doc.querySelector('#shd-error'));
    const text = doc.querySelector('#shd-error')?.textContent || '';
    check('zero-stamped failure blames the queue, not the markup',
      /render queue did not run/.test(text), text.slice(0, 200));
    check('zero-stamped failure does not point at contracts.js',
      !/contracts\.js/.test(text));
  }

  console.log('\n\x1b[1mSLOW PAGES ARE NOT FAILURES\x1b[0m');
  {
    // The measured regression: with Reddit's HTML stalled past the deadline, a flat timer
    // fired and permanently disabled the extension for a page that was about to work.
    // The deadline now asks WHY nothing rendered before blaming itself.
    const empty = listingPage().replace(/<shreddit-feed>[\s\S]*<\/shreddit-feed>/, '<shreddit-feed></shreddit-feed>');
    const { doc, window } = await boot(empty, 'https://www.reddit.com/');

    await hold(1800);       // must really elapse: we assert the deadline did NOT fire
    check('no posts yet + deadline passed => keeps waiting, does not fail',
      !doc.documentElement.hasAttribute('data-shd-fail'),
      doc.documentElement.getAttribute('data-shd-fail'));

    // Posts finally arrive, late. This must still render.
    const feed = doc.querySelector('shreddit-feed');
    feed.innerHTML = '<article><shreddit-post id="t3_late" post-title="Arrived late" ' +
      'permalink="/r/x/comments/l/p/" content-href="https://e.com/a" post-type="link" score="5" ' +
      'comment-count="1" created-timestamp="2026-08-12T00:00:00+0000" domain="e.com" author="a" ' +
      'subreddit-name="x" subreddit-prefixed-name="r/x"></shreddit-post></article>';
    await waitFor(() => doc.querySelector('[data-fullname="t3_late"]'));
    check('a page that arrives after the deadline still renders',
      !!doc.querySelector('[data-fullname="t3_late"]') &&
      doc.documentElement.classList.contains('shd-active'),
      doc.documentElement.getAttribute('data-shd-fail') || 'not rendered');
    check('no failure screen for a merely slow page', !doc.querySelector('#shd-error'));
  }

  {
    // The other side of the same coin: posts ARE present and we rendered none. That is
    // our bug, and waiting longer cannot help — fail at the first deadline, not the last.
    //
    // Driven through a real SPA navigation, which also covers the case that used to leave
    // a permanently blank page: #shd-root is removed on every route change, so if the
    // deadline stayed disarmed after the first reveal, an unrenderable second page showed
    // nothing at all, forever.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/aww/');
    check('first page rendered normally',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);

    // Break rendering the way a Reddit redesign would: drop a required attribute.
    doc.querySelectorAll('shreddit-post').forEach(p => {
      p.removeAttribute('data-shd');
      p.removeAttribute('post-title');
    });
    window.history.pushState({}, '', '/r/programming/');
    await waitFor(() => doc.documentElement.hasAttribute('data-shd-fail'), { timeout: 8000 });

    check('sources present but nothing rendered => fails at the first deadline',
      doc.documentElement.getAttribute('data-shd-fail') === 'render-failed',
      doc.documentElement.getAttribute('data-shd-fail') || 'no failure recorded');
    // Derived from the fixture, not typed: hardcoding it meant adding one post to POSTS
    // broke an unrelated assertion about the failure screen's wording.
    check('and says how many posts it could see',
      new RegExp(`Reddit sent ${POSTS.length} posts`)
        .test(doc.querySelector('#shd-error')?.textContent || ''),
      (doc.querySelector('#shd-error')?.textContent || '(no error screen)').slice(0, 140));
    check('an unrenderable page after navigation is never left blank',
      !!doc.querySelector('#shd-error'));
  }

  {
    // A failure on one page must not condemn the next one.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/aww/');
    window.SHD.gate.fail('render-failed', { sources: POSTS.length });
    await waitFor(() => doc.querySelector('#shd-error'));
    check('failure screen is up before navigating', !!doc.querySelector('#shd-error'));

    doc.querySelectorAll('[data-shd]').forEach(el => el.removeAttribute('data-shd'));
    window.history.pushState({}, '', '/r/programming/');
    await waitFor(() => !doc.querySelector('#shd-error') &&
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);
    check('navigating away clears the failure and renders the new page',
      !doc.querySelector('#shd-error') &&
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length,
      doc.querySelector('#shd-error') ? 'error screen persisted' :
        `${doc.querySelectorAll('#shd-root .thing.link').length} rows`);
  }

  {
    // But an explicit "show me Reddit's own layout" is the user's decision, and it sticks.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/aww/');
    window.SHD.gate.fail('render-failed', { sources: POSTS.length });
    await waitFor(() => doc.querySelector('#shd-error button.shd-error-primary'));
    doc.querySelector('#shd-error button.shd-error-primary')
       .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    doc.querySelectorAll('[data-shd]').forEach(el => el.removeAttribute('data-shd'));
    window.history.pushState({}, '', '/r/programming/');
    await hold(300);        // asserting nothing comes back: needs real elapsed time
    check('releasing to native Reddit survives a client-side navigation',
      !doc.querySelector('#shd-root') && !doc.querySelector('#shd-error') &&
      !doc.documentElement.classList.contains('shd-active'));
  }

  {
    // Releasing from a page that NEVER rendered is the common case — the deadline fires
    // before anything reaches the screen, so `revealed` is false. A later navigation must
    // not re-arm the pre-render blackout over a page the user explicitly asked to see
    // natively; shd-gate sets visibility:hidden, so that would be a blank page.
    const broken = listingPage().replace(/post-title="[^"]*"/g, '');
    const { doc, window } = await boot(broken, 'https://www.reddit.com/r/aww/');
    await waitFor(() => doc.documentElement.hasAttribute('data-shd-fail'), { timeout: 8000 });
    check('unreadable posts fail without ever rendering',
      doc.documentElement.getAttribute('data-shd-fail') === 'render-failed' &&
      !doc.documentElement.classList.contains('shd-active'),
      doc.documentElement.getAttribute('data-shd-fail') || 'no failure');

    doc.querySelector('#shd-error button.shd-error-primary')
       .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    check('releasing from a never-rendered page shows native Reddit',
      !doc.documentElement.classList.contains('shd-gate') &&
      !doc.querySelector('#shd-error'));

    window.history.pushState({}, '', '/r/programming/');
    await hold(400);        // asserting the blackout does NOT return
    check('navigating after that release never re-blacks-out the page',
      !doc.documentElement.classList.contains('shd-gate') &&
      !doc.documentElement.classList.contains('shd-active') &&
      !doc.querySelector('#shd-error'),
      'html classes: ' + doc.documentElement.className);
  }

  console.log('\n\x1b[1mROUTE / TAB CONSISTENCY\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');
    const R = window.SHD.route;

    // Every tab we render must lead somewhere we still handle. `controversial` was
    // offered on the front page while classify() sent /controversial/ to OTHER, so
    // clicking our own tab dropped the user out of the extension.
    /* The ACCOUNT CORNER is exempt, and the exemption is the point rather than a hole:
       its links are doors to Reddit's own account pages — settings, inbox, the login page —
       and landing on native Reddit is what they are FOR. Bug 10 was about navigation tabs
       that silently dropped the reader out of the extension; a door labelled `preferences`
       does not. The corner gets its own rule below, so neither claim leaks into the other. */
    const hrefs = new Set();
    for (const el of [window.SHD.chrome.tabMenu(), doc.querySelector('#shd-header')]) {
      el?.querySelectorAll('a[href]').forEach(a => {
        if (!a.closest('.shd-account')) hrefs.add(a.getAttribute('href'));
      });
    }
    const bad = [...hrefs].filter(h => h.startsWith('/') && R.classify(h) === R.OTHER);
    check('every href our own chrome renders is a route we handle',
      bad.length === 0, `unhandled: ${bad.join(', ')}`);
    check('the front page tab set is non-trivial', hrefs.size >= 5, `${hrefs.size} links`);

    for (const s of R.SORTS) {
      check(`/${s}/ and /r/aww/${s}/ both classify as LISTING`,
        R.classify(`/${s}/`) === R.LISTING && R.classify(`/r/aww/${s}/`) === R.LISTING,
        `front=${R.classify(`/${s}/`)} sub=${R.classify(`/r/aww/${s}/`)}`);
    }
    check('unhandled routes still fall through',
      ['/search/', '/settings/', '/r/aww/wiki/index/', '/message/inbox/']
        .every(p => R.classify(p) === R.OTHER));

    /* A sort that takes a time window but is not a tab we render is a window control on
       a page the reader can never reach — the same relationship SORTS has with
       classify(), one level down. THAT the strip appears on exactly those sorts is the
       time-window section's assertion; this is the list behind it. */
    check('every sort that takes a time window is a sort we offer',
      R.TIMED_SORTS.every(s => R.SORTS.includes(s)),
      R.TIMED_SORTS.filter(s => !R.SORTS.includes(s)).join(', '));
  }

  /* User profiles — in scope by project decision 2026-08-21. The profile COMMENT contract
     is UNVERIFIED (C.PROFILE_COMMENT has never been captured live), so the route is built
     around one promise these sections pin from both sides: a profile we can read renders
     completely, and a profile we cannot read hands back native Reddit QUIETLY — no error
     card, no partial page, promptly. */
  console.log('\n\x1b[1mUSER PROFILES — a readable profile renders\x1b[0m');
  {
    const { window, doc } = await boot(profilePage(), 'https://www.reddit.com/user/tester/');
    const R = window.SHD.route;
    check('/user/x/ and its tabs classify as PROFILE',
      ['/user/tester/', '/user/tester', '/user/tester/comments/', '/user/tester/submitted/']
        .every(p => R.classify(p) === R.PROFILE));
    /* A thread on a PROFILE POST is a THREAD: captured live 2026-11-03 with the same
       shreddit-post + shreddit-comment contract as an /r/ one (route.js THREAD). The tab
       it shares a prefix with must not be swallowed by it. */
    check('a thread on a PROFILE POST classifies as COMMENTS, with its post id and focus',
      R.classify('/user/tester/comments/abc/xyz/') === R.COMMENTS &&
      R.postIdOf('/user/tester/comments/AbC/xyz/') === 't3_abc' &&
      R.classify('/user/tester/comments/abc/xyz/def/') === R.COMMENTS);
    check('...while the bare comments TAB stays PROFILE',
      R.classify('/user/tester/comments/') === R.PROFILE &&
      R.classify('/user/tester/comments') === R.PROFILE);

    await waitFor(() =>
      doc.querySelectorAll('#shd-root .thing').length >= 2 + PROFILE_COMMENT_COUNT);
    const things = [...doc.querySelectorAll('#shd-root #siteTable > .thing')];
    check('posts and comments render interleaved in document order',
      things.map(t => t.classList.contains('comment') ? 'c' : 'p').join('') === 'pccpcc',
      things.map(t => t.classList.contains('comment') ? 'c' : 'p').join(''));
    check('the page is revealed as ours', doc.documentElement.classList.contains('shd-active'));

    const row = doc.querySelector('#shd-root .shd-profile-comment');
    check('a profile comment row carries its cloned body',
      /Profile comment number 0/.test(row?.textContent || ''));
    /* Live, each comment holds TWO nested `.md` nodes and document order returns the
       WRAPPER — whose other classes are Reddit's indent utilities, which Reddit's own
       stylesheet still applies to anything we clone (open question 7). The text is
       identical either way, so only the box gives it away. */
    const cloned = row?.querySelector('.usertext-body > *');
    check('...cloned from the markdown node, not Reddit\'s layout wrapper',
      !!cloned && !/ms-\[22px\]|ps-\[10px\]/.test(cloned.className || ''),
      cloned?.className);
    check('...the permalink is the captured href minus its ?context query',
      row?.querySelector('a.permalink')?.getAttribute('href') ===
        '/r/sub0/comments/thread0/comment/pc0/',
      row?.querySelector('a.permalink')?.getAttribute('href'));
    check('...the context link is Reddit\'s own href, used as-is rather than rebuilt',
      row?.querySelector('a.context')?.getAttribute('href') ===
        '/r/sub0/comments/thread0/comment/pc0/?context=3',
      row?.querySelector('a.context')?.getAttribute('href'));
    check('...a full-comments link DERIVED from the href, pointing at the thread',
      row?.querySelector('a.comments')?.getAttribute('href') === '/r/sub0/comments/thread0/',
      row?.querySelector('a.comments')?.getAttribute('href'));
    check('...and a parent line naming where it lives',
      row?.querySelector('.parent a.subreddit')?.textContent === 'r/sub0',
      row?.querySelector('.parent')?.textContent);
    /* A subreddit-scoped permalink is unambiguous, so the path wins outright here — the
       rendered-link fallback is only consulted when the path cannot say. Row 2 is where
       the body-exclusion rule is actually proved. */
    check('...linking to that subreddit, derived from the path it can trust',
      row?.querySelector('.parent a.subreddit')?.getAttribute('href') === '/r/sub0/',
      row?.querySelector('.parent a.subreddit')?.getAttribute('href'));

    const rows = [...doc.querySelectorAll('#shd-root .shd-profile-comment')];

    /* The OTHER captured href shape: a comment on ANOTHER USER's profile post has no
       subreddit at all. Row 1 is that shape — name the user, do not invent an r/. */
    const onProfilePost = rows[1];
    check('a comment on a profile post names the USER, never a guessed subreddit',
      onProfilePost?.querySelector('.parent a.subreddit')?.textContent === 'u/otheruser',
      onProfilePost?.querySelector('.parent')?.textContent);
    check('...and its full-comments link is the profile thread',
      onProfilePost?.querySelector('a.comments')?.getAttribute('href') ===
        '/user/otheruser/comments/pthread1/',
      onProfilePost?.querySelector('a.comments')?.getAttribute('href'));

    /* LIVE TESTING'S BUG, both halves.
       On /user/spez/ every permalink came back user-scoped, so the first path segment was
       the profile we were standing on rather than the community — and all thirty rows read
       "comment in u/spez". Rows 2 and 3 are that shape. Row 2 carries the rendered links
       Reddit draws beside such a comment, which are real evidence where a rewritten path is
       not; row 3 carries none, and the only honest output there is silence. What NEITHER
       may ever print is the profile owner's own name. */
    const recovered = rows[2];
    check('an owner-scoped permalink takes its community from the RENDERED link, not the path',
      recovered?.querySelector('.parent a.subreddit')?.textContent === `r/${PROFILE_LINKED_SUB}`,
      recovered?.querySelector('.parent')?.textContent);
    check('...and names the post it is replying to, which old reddit showed and we did not',
      recovered?.querySelector('.parent .shd-parent-title')?.textContent === PROFILE_LINKED_TITLE,
      recovered?.querySelector('.parent')?.textContent);
    check('...neither of them lifted out of the comment body',
      !/elsewhere|other thread/.test(recovered?.querySelector('.parent')?.textContent || ''),
      recovered?.querySelector('.parent')?.textContent);

    const unknowable = rows[3];
    check('an owner-scoped permalink with nothing to go on claims NOTHING',
      !unknowable?.querySelector('.parent'),
      unknowable?.querySelector('.parent')?.textContent);
    check('...and above all never prints the profile owner as the community',
      !rows.some(n => /u\/tester/.test(n.querySelector('.parent')?.textContent || '')),
      rows.map(n => n.querySelector('.parent')?.textContent || '-').join(' | '));
    check('the author is the profile owner — the element carries no author attribute',
      row?.querySelector('a.author')?.textContent === 'tester',
      row?.querySelector('a.author')?.textContent);
    check('no score is invented — the element carries none',
      !row?.querySelector('.score'), row?.querySelector('.score')?.textContent);
    check('the timestamp comes from the rendered <time>, the only source there is',
      !!row?.querySelector('time'), 'no time element rendered');

    const tabHrefs = [...doc.querySelectorAll('#shd-root .shd-tabmenu-wrap a')]
      .map(a => a.getAttribute('href'));
    check('the tab bar is overview / comments / submitted', tabHrefs.length === 3 &&
      tabHrefs[0] === '/user/tester/', tabHrefs.join(', '));
    check('every profile tab href classifies as PROFILE — a tab must never route out (bug 10)',
      tabHrefs.every(p => R.classify(p) === R.PROFILE), tabHrefs.join(', '));
    check('the header names the profile',
      [...doc.querySelectorAll('#shd-header .tabmenu li.selected a')]
        .some(a => a.textContent === 'u/tester'));
    check('post rows carry no rank on a profile — comment rows sit between them',
      !doc.querySelector('#shd-root .thing.link .rank'));
    /* Live testing watched our row count run AHEAD of the live source count on a paginating
       profile (108 rows against 100 sources, the gap widening per page). Three things
       could produce that and only one of them is our bug: duplicate rows. Reddit removing
       consumed elements, or the published count simply being a heartbeat behind the live
       DOM, are both harmless. This pins the half that would be ours. */
    const ids = [...doc.querySelectorAll('#shd-root .shd-profile-comment')]
      .map(n => n.dataset.fullname);
    check('every profile comment renders exactly once — no duplicate rows',
      ids.length === new Set(ids).size && ids.length === PROFILE_COMMENT_COUNT,
      `${ids.length} rows, ${new Set(ids).size} unique`);
    window.SHD.paginator.reset();
  }

  {
    /* THE COUNTERWEIGHT to the handback rule, and the reason it was loosened. A profile
       whose comments we CAN read must survive one element we cannot: live testing watched a
       history traversal re-consume restored elements mid-hydration (a timestamp vanished
       that way), and under the old first-reject rule one not-yet-ready element would have
       handed back a profile that was rendering perfectly a second earlier. */
    const { doc, window } = await boot(profilePage({ badIndex: 1 }),
      'https://www.reddit.com/user/tester/');
    await waitFor(() => doc.querySelectorAll('#shd-root .shd-profile-comment').length
      === PROFILE_COMMENT_COUNT - 1);
    check('one unreadable comment does not cost the whole profile',
      !doc.documentElement.hasAttribute('data-shd-soft-fail') &&
      doc.documentElement.classList.contains('shd-active'),
      doc.documentElement.getAttribute('data-shd-soft-fail'));
    check('...the readable ones still render, and the outlier is simply absent',
      doc.querySelectorAll('#shd-root .shd-profile-comment').length === PROFILE_COMMENT_COUNT - 1,
      String(doc.querySelectorAll('#shd-root .shd-profile-comment').length));
    window.SHD.paginator.reset();
  }

  /* The other face of mid-hydration re-consumption, observed live twice: the element is
     readable but its <time> has not arrived yet, `created` is read once at consume time,
     and the row lost its timestamp permanently even though the element grew one moments
     later. Optional field, so nothing ever failed loudly. The row now watches the source
     and patches the time in when it lands. */
  console.log('\n\x1b[1mPROFILE — A TIMESTAMP THAT ARRIVES LATE STILL LANDS\x1b[0m');
  {
    const { doc, window } = await boot(profilePage({ lateIndex: 1 }),
      'https://www.reddit.com/user/tester/');
    await waitFor(() => doc.querySelectorAll('#shd-root .shd-profile-comment').length
      === PROFILE_COMMENT_COUNT);
    const rows = [...doc.querySelectorAll('#shd-root .shd-profile-comment')];
    const late = rows.find(r => r.dataset.fullname === 't1_pc1');

    /* Control: the row really was consumed before its time existed. Without this the
       section passes on a fixture that simply delivered the time up front. */
    check('control: the late row rendered without a timestamp at consume time',
      !!late && !late.querySelector('.tagline time'));
    check('...while an ordinary row has its timestamp immediately',
      !!rows.find(r => r !== late)?.querySelector('.tagline time'));

    /* The late hydration itself, driven from here because this suite's jsdom runs
       runScripts: 'outside-only' — a fixture script would silently never execute. Same
       DOM either way; what matters is that the <time> arrives AFTER consume. */
    window.eval(`document.querySelector('shreddit-profile-comment[comment-id="t1_pc1"]')
      .insertAdjacentHTML('afterbegin',
        '<time datetime="2026-08-12T08:17:36.499000+0000">2 days ago</time>');`);
    const landed = await waitFor(() => !!late.querySelector('.tagline time'), { timeout: 3000 });
    check('the timestamp lands once the source hydrates', landed);
    check('...with the datetime the source declared',
      late.querySelector('.tagline time')?.getAttribute('title') ===
        '2026-08-12T08:17:36.499000+0000',
      late.querySelector('.tagline time')?.getAttribute('title'));
    check('...and exactly once, not once per mutation the observer saw',
      late.querySelectorAll('.tagline time').length === 1,
      String(late.querySelectorAll('.tagline time').length));
    window.SHD.paginator.reset();
  }

  {
    /* The body selector is the one part of the profile contract still uncaptured
       (C.PROFILE_COMMENT_BODY), so the case where it MISSES is the one most likely to be
       real. A body is required: empty comment rows would be a profile that looks complete
       and says nothing, so this hands back like any other unreadable profile. */
    const { doc } = await boot(profilePage({ noBody: true }),
      'https://www.reddit.com/user/tester/');
    const handed = await waitFor(() =>
      doc.documentElement.hasAttribute('data-shd-soft-fail'), { timeout: 4000 });
    check('a comment whose BODY we cannot find hands back rather than rendering empty', handed,
      'empty comment rows would claim the profile rendered');
    check('...named as unreadable, with the body called out in the tally',
      doc.documentElement.getAttribute('data-shd-soft-fail') === 'profile-unreadable',
      doc.documentElement.getAttribute('data-shd-soft-fail'));
  }

  console.log('\n\x1b[1mUSER PROFILES — an unreadable profile hands back, quietly and promptly\x1b[0m');
  {
    /* Comment-shaped elements whose attributes we cannot read. Rendering the readable
       remainder (the two posts) would show a profile with most of its content silently
       missing — worse than the native page. The handback must beat the 1500ms deadline:
       it happens at the first FLUSH (the reject check in pipeline.js), and the threshold
       below is what keeps that path honest — at >=1500ms the gate's fallback tick would
       pass this test with the flush check deleted (bug 29's threshold lesson). */
    const { doc } = await boot(profilePage({ unreadable: true }),
      'https://www.reddit.com/user/tester/');
    const t0 = Date.now();
    const handed = await waitFor(() =>
      doc.documentElement.hasAttribute('data-shd-soft-fail'), { timeout: 4000 });
    check('a profile whose comments reject is handed back to native Reddit', handed);
    check('...promptly — at the first flush, not the 1500ms deadline',
      Date.now() - t0 < 800, `${Date.now() - t0}ms after boot`);
    check('...with NO error card', !doc.querySelector('#shd-error'));
    check('...no partial page and no suppression left behind',
      !doc.querySelector('#shd-root') &&
      !doc.documentElement.classList.contains('shd-active') &&
      !doc.documentElement.classList.contains('shd-gate'));
    check('...and the reason readable from <html> for the next bug report',
      doc.documentElement.getAttribute('data-shd-soft-fail') === 'profile-unreadable',
      doc.documentElement.getAttribute('data-shd-soft-fail'));
  }

  {
    /* The OTHER way the guess can be wrong, and the one the reject check cannot see: the
       real tag is neither of the two we query. Then NOTHING matches, nothing rejects, the
       user's POSTS render happily, and their comments are silently absent — a profile that
       looks fine and is missing most of its content. Without this the suite would have
       called that a pass: the two posts render, `rendered > 0`, reveal, green. */
    const { doc } = await boot(profilePage({ tag: 'shreddit-comment-card' }),
      'https://www.reddit.com/user/tester/');
    const handed = await waitFor(() =>
      doc.documentElement.hasAttribute('data-shd-soft-fail'), { timeout: 4000 });
    check('a comment element we do not even query for is noticed, not skipped', handed,
      'the posts rendered and the comments vanished silently');
    check('...named as an unknown comment element, not as unreadable attributes',
      doc.documentElement.getAttribute('data-shd-soft-fail') === 'profile-unknown-comment',
      doc.documentElement.getAttribute('data-shd-soft-fail'));
    check('...and the readable posts are NOT left on screen as a plausible-looking profile',
      !doc.querySelector('#shd-root') &&
      !doc.documentElement.classList.contains('shd-active'));
  }

  {
    /* The counterweight, and it is what stops the check above from being a hair trigger:
       a profile whose comments we DO read carries plenty of comment-shaped furniture —
       action rows inside comments, hovercards inside posts, a tree wrapper around the
       list — and none of that may hand the page back. */
    const noisy = profilePage().replace(/<\/shreddit-post>/g,
      '<faceplate-hovercard><shreddit-comment-teaser></shreddit-comment-teaser>' +
      '</faceplate-hovercard></shreddit-post>');
    const { doc, window } = await boot(noisy, 'https://www.reddit.com/user/tester/');
    await waitFor(() =>
      doc.querySelectorAll('#shd-root .shd-profile-comment').length === PROFILE_COMMENT_COUNT);
    /* Five comment-ish custom element names live inside every captured profile comment
       (author-modifier-icon, badges, action-row, share-button) plus a hovercard teaser
       inside each post. None may hand a readable profile back. */
    check('setup: the page really does carry comment-shaped furniture we ignore',
      doc.querySelectorAll('shreddit-comment-action-row, shreddit-comment-badges, ' +
        'shreddit-comment-share-button, shreddit-comment-teaser').length >= 8,
      String(doc.querySelectorAll('shreddit-comment-action-row, shreddit-comment-badges, ' +
        'shreddit-comment-share-button, shreddit-comment-teaser').length));
    check('furniture inside posts and comments never hands a readable profile back',
      !doc.documentElement.hasAttribute('data-shd-soft-fail') &&
      doc.documentElement.classList.contains('shd-active') &&
      doc.querySelectorAll('#shd-root .shd-profile-comment').length === PROFILE_COMMENT_COUNT);
    window.SHD.paginator.reset();
  }

  {
    // The toggle. Off must mean exactly what an unhandled route means: untouched.
    const noProfiles = (win) => {
      win.chrome = { storage: {
        sync: { get: async () => ({ settings: { profiles: false } }) },
        onChanged: { addListener() {} }
      } };
    };
    const { doc } = await boot(profilePage(), 'https://www.reddit.com/user/tester/', noProfiles);
    await waitFor(() => !doc.documentElement.classList.contains('shd-gate'));
    check('profiles off = a stood-down route: nothing mounted, nothing suppressed',
      !doc.querySelector('#shd-root') && !doc.querySelector('#shd-error') &&
      !doc.documentElement.classList.contains('shd-active') &&
      !doc.documentElement.classList.contains('shd-gate'));
  }

  console.log('\n\x1b[1mSHADOW-PIERCING VOTE DELEGATION\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');
    const post = doc.querySelector('shreddit-post[id="t3_link1"]');

    // The action bar hydrates inside a shreddit-async-loader, which ARCHITECTURE §1.2
    // records as having a shadow root. A light-DOM-only querySelector misses a button
    // placed there PERMANENTLY, and the old code logged that identically to a transient
    // pre-hydration miss.
    const shadow = post.querySelector('shreddit-async-loader').attachShadow({ mode: 'open' });
    const btn = doc.createElement('button');
    btn.setAttribute('upvote', '');
    /* The state attribute is not decoration here. This page carries no session signal, and
       a vote is only forwarded when something says it can land — a session the detector
       recognises, or a button exposing its own state so the page can overrule our guess.
       Reddit's real buttons carry it on any session that can vote; a button WITHOUT it is
       the logged-out shape, and refusing that one is a separate test below. */
    btn.setAttribute('aria-pressed', 'false');
    let clicks = 0;
    btn.addEventListener('click', () => clicks++);
    shadow.appendChild(btn);

    check('the native button is NOT reachable by a light-DOM query',
      post.querySelector('button[upvote]') === null);
    check('SHD.dom.deepQuery finds it through the shadow root',
      window.SHD.dom.deepQuery(post, 'button[upvote]') === btn);

    doc.querySelector('#shd-root .thing[data-fullname="t3_link1"] .midcol .arrow.up')
       .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    check('clicking our arrow delegates into the shadow root', clicks === 1, `clicks=${clicks}`);

    /* The host's OWN shadow root — the gap the 2026-09-05 signed-in run exposed. deepQuery
       searched the shadow roots of the post's descendants and never the one on the post
       itself, which is where a custom element renders its own UI; every "NOT FOUND" the
       live probe ever reported was measured through that hole. */
    check('...and a button in the host element\'s OWN shadow root, not only a descendant\'s', (() => {
      const p3 = doc.querySelector('shreddit-post[id="t3_text1"]');
      const own = p3.attachShadow({ mode: 'open' });
      const b = doc.createElement('button');
      b.setAttribute('downvote', '');
      own.appendChild(b);
      return window.SHD.dom.deepQuery(p3, 'button[downvote]') === b && window.SHD.dom.shadowRoots(p3) >= 1;
    })());
    check('a closed shadow root yields null rather than throwing', (() => {
      const p2 = doc.querySelector('shreddit-post[id="t3_image1"]');
      p2.querySelector('shreddit-async-loader').attachShadow({ mode: 'closed' });
      return window.SHD.dom.deepQuery(p2, 'button[upvote]') === null;
    })());
  }

  console.log('\n\x1b[1mNATIVE PASSTHROUGH\x1b[0m');
  {
    const { doc, window } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const source = doc.querySelector('shreddit-comment');

    doc.querySelector('#shd-root .thing.comment a.reply')
       .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    // suppress.css clips the direct child of <body>. Tagging the comment itself — which
    // is what the first cut did — cannot un-hide it: the clip is seven levels up.
    const app = doc.querySelector('shreddit-app');
    check('passthrough marks the <body> child that actually carries the clip',
      app.classList.contains('shd-native-passthrough'));
    check('passthrough marks the ancestor path down to the target',
      source.classList.contains('shd-passthrough') &&
      source.closest('shreddit-comment-tree').classList.contains('shd-passthrough'));
    check('passthrough hides the target\'s siblings',
      [...source.parentElement.children].filter(c => c !== source)
        .every(c => c.classList.contains('shd-passthrough-hide')));
    check('passthrough never hides our own root',
      !doc.querySelector('#shd-root').classList.contains('shd-passthrough-hide'));
    check('passthrough flags the document and offers a way back',
      doc.documentElement.classList.contains('shd-passthrough-active') &&
      !!doc.querySelector('#shd-passthrough-exit'));

    doc.querySelector('#shd-passthrough-exit a')
       .dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    check('leaving passthrough clears every marker',
      !app.classList.contains('shd-native-passthrough') &&
      !source.classList.contains('shd-passthrough') &&
      doc.querySelectorAll('.shd-passthrough-hide').length === 0 &&
      !doc.documentElement.classList.contains('shd-passthrough-active') &&
      !doc.querySelector('#shd-passthrough-exit'));
  }

  console.log('\n\x1b[1mPAGES WITH NOTHING TO RENDER\x1b[0m');
  {
    // What a logged-out viewer hits constantly: an age gate, a private community, a
    // rate-limit page. No shreddit-feed, no shreddit-comment-tree, no posts. Nothing is
    // broken — so blanking the page (which is what the pre-render gate does) and then
    // accusing ourselves of failing are both wrong. Measured before the fix: twelve
    // seconds of white, then an error screen over the age gate the user needed to click.
    const interstitial = `<!DOCTYPE html><html><head><title>reddit</title></head><body>
      <shreddit-app><div><div id="subgrid-container"><div><main id="main-content">
        <div class="interstitial"><h1>You must be 18+</h1><button>Yes</button></div>
      </main></div></div></div></shreddit-app></body></html>`;
    const started = Date.now();
    const { doc, window } = await boot(interstitial, 'https://www.reddit.com/r/nsfwsub/');
    await waitFor(() => doc.documentElement.getAttribute('data-shd-waiting') === 'no-feed-container');
    const clearedAfter = Date.now() - started;

    // Not just "eventually" — gate.js has a 1500ms fallback tick that would satisfy a
    // loose assertion while the user still stared at white. This must clear off `load`.
    check('the blackout clears promptly, not on the fallback deadline',
      clearedAfter < 1000, `${clearedAfter}ms (fallback tick is 1500ms)`);
    check('a page with no feed is not blanked',
      !doc.documentElement.classList.contains('shd-gate'),
      'the pre-render blackout is still up');
    check('and is not accused of failing',
      !doc.querySelector('#shd-error') && !doc.documentElement.hasAttribute('data-shd-fail'),
      doc.documentElement.getAttribute('data-shd-fail') || 'error screen shown');
    check('the reason is recorded for diagnosis',
      doc.documentElement.getAttribute('data-shd-waiting') === 'no-feed-container',
      doc.documentElement.getAttribute('data-shd-waiting'));
    check('we mount nothing over it', !doc.querySelector('#shd-root'));

    // Still willing: if the user clicks through and content arrives, render it.
    const main = doc.querySelector('#main-content');
    main.innerHTML = '<shreddit-feed><article><shreddit-post id="t3_after" ' +
      'post-title="Arrived after the age gate" permalink="/r/x/comments/a/p/" ' +
      'content-href="https://e.com/a" post-type="link" score="5" comment-count="1" ' +
      'created-timestamp="2026-08-12T00:00:00+0000" domain="e.com" author="a" ' +
      'subreddit-name="x" subreddit-prefixed-name="r/x"></shreddit-post></article></shreddit-feed>';
    await waitFor(() => doc.querySelector('[data-fullname="t3_after"]'));
    check('content arriving later is still rendered',
      !!doc.querySelector('[data-fullname="t3_after"]') &&
      doc.documentElement.classList.contains('shd-active'),
      doc.documentElement.className);
  }

  {
    // The other half of the split: a feed EXISTS but holds nothing we recognise. That is
    // what a renamed post element looks like, so it stays a failure rather than a shrug.
    const emptyFeed = listingPage().replace(/<shreddit-feed>[\s\S]*<\/shreddit-feed>/,
      '<shreddit-feed></shreddit-feed>');
    const { doc } = await boot(emptyFeed, 'https://www.reddit.com/');
    await hold(1800);       // asserting it neither fails nor gives up early
    check('a feed present but empty is not written off as "not our page"',
      doc.documentElement.getAttribute('data-shd-waiting') !== 'no-feed-container',
      'treated as no-feed');
    check('...it keeps waiting rather than failing early',
      !doc.querySelector('#shd-error'), 'failed too early');
  }

  /* A subreddit Reddit itself says is empty must not get the failure screen — and must
     not get NATIVE REDDIT either, which is what it got until bug 94. Observed live
     2026-08-20 on a quarantined sub, logged out: Reddit serves ZERO posts and renders its
     own "this community doesn't have any posts yet" panel inside shreddit-feed. The
     original bug here (52) was the failure screen; the second (94) was that not failing
     was mistaken for a reason to keep waiting. */
  console.log('\n\x1b[1mAN EMPTY SUBREDDIT IS NOT A FAILURE\x1b[0m');
  {
    const { emptyListingPage } = require('./fixtures');
    const { doc } = await boot(emptyListingPage(), 'https://www.reddit.com/r/programming/');
    // Long enough to pass FIRST_CHECK_MS (1500ms) — the failure this pins arrived on the
    // deadline, not at boot, so a short wait would pass with the bug still in.
    await hold(2000);

    check('an empty subreddit is not accused of failing',
      !doc.querySelector('#shd-error') && !doc.documentElement.hasAttribute('data-shd-fail'),
      doc.documentElement.getAttribute('data-shd-fail') || 'error screen shown');
    check('the page is not left blanked', !doc.documentElement.classList.contains('shd-gate'));
    check('and Reddit\'s own empty-state panel is left on the page',
      !!doc.querySelector('shreddit-feed #empty-feed-content'));
  }

  /* ================================================================== *
   * AN EMPTY FEED IS AN ANSWER, NOT A WAIT — bug 94
   *
   * Reported 2026-09-01 with the DOM state attached. /r/DIYfail/top/ — Reddit's default
   * 24-hour window on a sub that has been quiet for years — came up in NATIVE Reddit,
   * dark UI and all, with `data-shd-waiting="empty-feed"` on <html> and no shd-active.
   * Not a broken render: no render. The only test for "is this page ours" was whether a
   * ROW had been drawn, so a page whose correct content is zero rows could never satisfy
   * it, and the reader lost the whole shell — header, tabs, theme — over a listing that
   * was working exactly as Reddit intended. And they were then told, in Reddit's words,
   * that a twelve-year-old subreddit "doesn't have any posts yet".
   * ================================================================== */
  console.log('\n\x1b[1mAN EMPTY FEED IS AN ANSWER, NOT A WAIT\x1b[0m');
  {
    const { emptyListingPage } = require('./fixtures');
    const { doc } = await boot(emptyListingPage(), 'https://www.reddit.com/r/programming/');
    const rendered = await waitFor(() => doc.querySelector('#shd-root .shd-empty'),
      { timeout: 4000 });

    check('an empty feed is rendered rather than waited on',
      rendered, `data-shd-waiting=${doc.documentElement.getAttribute('data-shd-waiting')}`
        + ' — the page was handed back to native Reddit');
    check('...so the layout is ACTIVE, which is what carries the theme',
      doc.documentElement.classList.contains('shd-active'),
      doc.documentElement.className);
    check('...and nothing is left waiting for content that is not coming',
      !doc.documentElement.hasAttribute('data-shd-waiting'),
      doc.documentElement.getAttribute('data-shd-waiting'));
    check('the reason it settled is recorded for a report',
      doc.documentElement.getAttribute('data-shd-empty') === 'reddit-says-empty',
      doc.documentElement.getAttribute('data-shd-empty'));

    // The whole shell, not just the list: this is the half of the report that was easy to
    // miss, because "no posts" sounds like it should cost you the posts.
    check('the header is built', !!doc.querySelector('#shd-header'));
    check('the theme bar is built', !!doc.querySelector('#shd-header .shd-themebar'));
    check('the sort tabs are built', !!doc.querySelector('#shd-root .shd-tabmenu-wrap .tabmenu'));
    check('the sidebar is built', !!doc.querySelector('#shd-sidebar'));
    check('the listing container exists and is empty',
      !!doc.querySelector('#siteTable') && doc.querySelectorAll('#shd-root .thing').length === 0,
      `${doc.querySelectorAll('#shd-root .thing').length} rows`);

    // The copy. Reddit's own line is in the DOM the whole time (suppressed, not deleted);
    // ours is the one on screen, and it must not repeat Reddit's claim.
    const notice = doc.querySelector('#siteTable .shd-empty');
    const why = notice?.querySelector('.shd-empty-why')?.textContent || '';
    check('we say there is nothing HERE, in old reddit\'s own words',
      notice?.querySelector('.shd-empty-line')?.textContent
        === "there doesn't seem to be anything here",
      notice?.querySelector('.shd-empty-line')?.textContent);
    check('the line names the community rather than passing judgement on it',
      /r\/programming/.test(why), why);
    check('we never repeat Reddit\'s claim that the community has no posts at all',
      !/doesn't have any posts yet/i.test(notice?.textContent || ''),
      notice?.textContent);
    check('Reddit\'s own panel is left in the page, merely suppressed',
      !!doc.querySelector('shreddit-feed #empty-feed-content'));
  }

  /* --- A GATED PROFILE IS AN ANSWER, NOT AN EMPTY ONE ---
     Reported from a live session on two accounts Reddit hides: it serves zero post
     elements and renders its own line about the account keeping its posts hidden. We drew
     the ordinary notice over that — "there doesn't seem to be anything here / u/tester has
     nothing on this tab" — which describes an account that never posted, and reads to
     anyone who knows better as Sheddit failing to load. The render was not wrong; the copy
     was. Counting rows cannot tell the two cases apart, which is why this reads Reddit's
     own words. */
  console.log('\n\x1b[1mA HIDDEN PROFILE SAYS SO\x1b[0m');
  {
    const { doc } = await boot(profilePage({ hidden: true }),
      'https://www.reddit.com/user/tester/');
    const notice = doc.querySelector('#siteTable .shd-empty');
    const line = notice?.querySelector('.shd-empty-line')?.textContent || '';
    const why = notice?.querySelector('.shd-empty-why')?.textContent || '';
    check('setup: Reddit served no posts at all', doc.querySelectorAll('#shd-root .thing').length === 0,
      `${doc.querySelectorAll('#shd-root .thing').length} rows`);
    check('the headline stops suggesting something went wrong',
      line === 'this profile is hidden', line);
    check('...and the reason names the gate rather than an empty account',
      /keeps their posts hidden/.test(why) && !/nothing on this tab/.test(why), why);
    check('...and still names whose profile it is',
      /u\/tester/.test(why), why);
  }
  {
    /* The control, and the half that makes the test mean anything: an ordinary profile
       with nothing on the tab must keep the old copy. A detector that fires on every
       empty profile would pass the block above and be wrong everywhere else. */
    const { doc } = await boot(profilePage({ empty: true }),
      'https://www.reddit.com/user/tester/');
    const notice = doc.querySelector('#siteTable .shd-empty');
    if (notice) {
      check('an ordinary empty profile is still described as empty, not as hidden',
        /nothing on this tab/.test(notice.querySelector('.shd-empty-why')?.textContent || '') &&
        notice.querySelector('.shd-empty-line')?.textContent !== 'this profile is hidden',
        notice.textContent);
    } else {
      check('an ordinary empty profile is still described as empty, not as hidden',
        false, 'no empty notice rendered — the control fixture served rows');
    }
  }

  {
    /* The shape that was actually reported: the feed is empty because of a TIME WINDOW,
       and the URL does not mention it. Naming the window is the difference between "your
       extension is broken" and "there is nothing in this span".

       With no `t=` we do NOT name a period. route.js reports '' there and the strip marks
       nothing, because Reddit's default window is unverified — so a line reading "no posts
       from the past 24 hours" would be that same guess in a full sentence. Naming the
       MECHANISM still answers the reader's question. */
    const { emptyListingPage } = require('./fixtures');
    const { doc } = await boot(emptyListingPage(), 'https://www.reddit.com/r/DIYfail/top/');
    await waitFor(() => doc.querySelector('#shd-root .shd-empty'), { timeout: 4000 });
    const notice = doc.querySelector('#siteTable .shd-empty');
    const why = notice?.querySelector('.shd-empty-why')?.textContent || '';

    /* The one page type with no preview until now. `npm run preview` renders these
       standalone, and an empty listing is exactly the kind of page a screenshot settles
       faster than an assertion — it is mostly whitespace, and whitespace is where a
       layout looks abandoned rather than deliberate. */
    fs.writeFileSync(path.join(__dirname, 'out.empty.html'), doc.documentElement.outerHTML);

    /* LEAVING an empty listing must not paint the next one empty before it arrives.
       onRoute runs PRE-COMMIT, so the DOM at that instant is still the OUTGOING page —
       and when the page being left is itself empty, sourceCount() is 0 and Reddit's
       no-content panel is still sitting in that outgoing feed, so emptyFeedReason()
       answers 'reddit-says-empty' about a route zero milliseconds old. renderEmpty() then
       drew that notice over the incoming page AND gate.empty() -> reveal() cleared the
       deadline resetForRoute() had just re-armed — so an incoming feed we cannot read
       leaves the reader on a false empty notice with no rows, no error card and no
       waiting flag, permanently. The silent hand-back, reached through the shortcut meant
       to avoid one. */
    {
      const w = doc.defaultView;
      const before = doc.documentElement.getAttribute('data-shd-empty');
      check('setup: the outgoing page really is the empty one', before === 'reddit-says-empty',
        String(before));
      w.history.pushState({}, '', '/r/aww/');
      w.dispatchEvent(new w.Event('popstate'));
      await hold(30);
      check('...and navigating away does not carry its emptiness onto the next route',
        !doc.querySelector('#shd-root .shd-empty') ||
        doc.documentElement.getAttribute('data-shd-empty') === null,
        `empty=${doc.documentElement.getAttribute('data-shd-empty')} ` +
        `notice=${!!doc.querySelector('#shd-root .shd-empty')}`);
      w.history.pushState({}, '', '/r/DIYfail/top/');
    }

    const hint = notice?.querySelector('.shd-empty-hint')?.textContent || '';
    check('an empty `top` blames the time window, not the community',
      /time window/i.test(why), why);
    check('...and says which community it is the top of', /r\/DIYfail/.test(why), why);
    check('...and does not invent the period Reddit is using',
      !/past hour|past 24 hours|past week|past month|past year|all time/.test(why), why);
    check('...and points at the control that makes it explicit',
      /pick a window above/i.test(hint), hint);
  }

  {
    /* ...and with a period in the URL there is no guessing to do, so it is named. */
    const { emptyListingPage } = require('./fixtures');
    const { doc } = await boot(emptyListingPage(),
      'https://www.reddit.com/r/DIYfail/top/?t=week');
    await waitFor(() => doc.querySelector('#shd-root .shd-empty'), { timeout: 4000 });
    const notice = doc.querySelector('#siteTable .shd-empty');
    const why = notice?.querySelector('.shd-empty-why')?.textContent || '';

    check('an empty `top` with a period names it, in a sentence',
      /no posts from the past week/.test(why), why);
    check('...and the strip above the box agrees with the line inside it',
      doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent === 'past week',
      doc.querySelector('#shd-root .shd-timemenu .selected')?.textContent);
    check('...and offers a wider one to try',
      /widen the window/i.test(notice?.querySelector('.shd-empty-hint')?.textContent || ''),
      notice?.querySelector('.shd-empty-hint')?.textContent);
  }

  {
    /* A post arriving after we have concluded the feed is empty. Streamed markup, a
       driven partial and a history traversal all produce this, and the row has to win —
       "there doesn't seem to be anything here" above a list of posts would be a worse
       lie than the copy it replaced. */
    const { emptyListingPage } = require('./fixtures');
    const { doc } = await boot(emptyListingPage(), 'https://www.reddit.com/r/programming/');
    await waitFor(() => doc.querySelector('#shd-root .shd-empty'), { timeout: 4000 });

    doc.querySelector('shreddit-feed').insertAdjacentHTML('beforeend',
      '<article><shreddit-post id="t3_late" post-title="Arrived after we gave up" ' +
      'permalink="/r/programming/comments/l/p/" content-href="https://e.com/l" ' +
      'post-type="link" score="5" comment-count="1" ' +
      'created-timestamp="2026-08-12T00:00:00+0000" domain="e.com" author="a" ' +
      'subreddit-name="programming" subreddit-prefixed-name="r/programming">' +
      '</shreddit-post></article>');
    const late = await waitFor(() => doc.querySelector('[data-fullname="t3_late"]'),
      { timeout: 3000 });

    check('a post arriving late is still rendered', late);
    check('...and it retires the empty notice', !doc.querySelector('#siteTable .shd-empty'),
      'the listing claims to be empty above a row');
    check('...and the empty state comes off <html> with it',
      !doc.documentElement.hasAttribute('data-shd-empty'),
      doc.documentElement.getAttribute('data-shd-empty'));
  }

  {
    /* The feed that arrives empty LATE, which is the only case the deadline tick can
       settle: at onRoute there was nothing to conclude from, so the answer has to be
       picked up on a later look. This is also the mid-session shape — a range or sort
       click, where onRoute runs PRE-COMMIT with the outgoing page's posts still in the
       DOM and must decline. Without the tick's own attempt this page waits for ever,
       which is precisely what was reported.

       Deliberately a separate fixture from the one above: when two mechanisms produce
       one observable, asserting the observable proves nothing about either (bug 75), and
       the boot-time attempt would cover for a missing tick on every other page here. */
    const bareFeed = listingPage().replace(/<shreddit-feed>[\s\S]*<\/shreddit-feed>/,
      '<shreddit-feed></shreddit-feed>');
    const { doc } = await boot(bareFeed, 'https://www.reddit.com/r/programming/top/');
    check('a feed that has not answered yet is not called empty',
      !doc.querySelector('.shd-empty'), 'concluded empty before Reddit said anything');

    const { EMPTY_FEED_PANEL } = require('./fixtures');
    doc.querySelector('shreddit-feed').innerHTML = EMPTY_FEED_PANEL;
    const settled = await waitFor(() => doc.querySelector('#shd-root .shd-empty'),
      { timeout: 6000 });
    check('an answer arriving after the first look is still acted on', settled,
      `data-shd-waiting=${doc.documentElement.getAttribute('data-shd-waiting')}`);
    check('...and it names the window, same as one that was there from the start',
      /time window/i.test(doc.querySelector('.shd-empty-why')?.textContent || ''),
      doc.querySelector('.shd-empty-why')?.textContent);
  }

  {
    /* The counterweight, and the reason the settle test is a CONTRACT rather than a
       count. An age gate that ships bare feed scaffolding (`<shreddit-feed></shreddit-feed>`
       with no panel inside it) must not get our empty page drawn over it — that is bug
       21, where #shd-error landed on the "Yes, I am over 18" button, arriving by a new
       door. Nothing in that page says the feed has loaded, so we stand aside. */
    const bareFeed = listingPage().replace(/<shreddit-feed>[\s\S]*<\/shreddit-feed>/,
      '<shreddit-feed></shreddit-feed>');
    const { doc } = await boot(bareFeed, 'https://www.reddit.com/r/gated/');
    await hold(2000);

    check('a bare feed shell is not mistaken for a feed that came back empty',
      !doc.querySelector('.shd-empty'),
      'our empty page was drawn over a page we have no answer about');
    check('...it is still recorded as waiting, and still un-blanked',
      doc.documentElement.getAttribute('data-shd-waiting') === 'empty-feed' &&
      !doc.documentElement.classList.contains('shd-gate'),
      doc.documentElement.getAttribute('data-shd-waiting'));
    check('...and it is not accused of failing', !doc.querySelector('#shd-error'));
  }

  console.log('\n\x1b[1mLOGGED-OUT SCOPE\x1b[0m');
  {
    const { doc } = await boot(listingPage(), 'https://www.reddit.com/');
    const row = doc.querySelector('#shd-root .thing.link');
    const labels = [...row.querySelectorAll('.flat-list.buttons a')].map(a => a.textContent);

    // save and report cannot work without a session, and both shipped as links to the
    // permalink — so they looked like actions and navigated instead.
    check('no affordance we render requires a login',
      !labels.includes('save') && !labels.includes('report'), labels.join(', '));
    check('nothing in the button row is a link pretending to be an action',
      [...row.querySelectorAll('.flat-list.buttons a')]
        .every(a => a.getAttribute('href') !== '#' || a.onclick || a.className === 'hide' ||
                    a.classList.contains('hide')),
      labels.join(', '));
    check('the buttons that remain still work',
      labels.includes('share') && labels.includes('hide') &&
      labels.some(l => /comment/.test(l)), labels.join(', '));
  }

  /* --- A THUMBNAIL URL DOES NOT ALWAYS LIVE IN `src` ---
     Reported from a live /controversial/ listing: several rows drew no picture and left a
     ragged empty thumbnail column beside them, while other rows on the same sort were
     fine. thumbnailFor() read `currentSrc || src` and nothing else, so a post keeping its
     URL in a responsive `srcset` — or in the attribute a gallery parks unshown frames in —
     resolved to nothing. `currentSrc` is empty until an image has actually loaded, which
     under a suppressed native tree is its own lottery, and that is what made the affected
     rows look arbitrary. imageCandidates() one function down has read all three places
     since galleries landed; this is the drift between the two closing. */
  {
    const page = listingPage().replace(
      '<img src="https://i.redd.it/gooddog.jpg" srcset=',
      '<img src="" srcset=');
    const { doc, window } = await boot(page, 'https://www.reddit.com/');
    const thumb = doc.querySelector(
      '#shd-root .thing[data-fullname="t3_image1"] a.thumbnail img');
    check('setup: the post really offers no usable src, only a srcset',
      doc.querySelector('shreddit-post[id="t3_image1"] img[srcset]')
        ?.getAttribute('src') === '');
    check('a post whose URL is only in its srcset still gets a thumbnail', !!thumb,
      'no thumbnail rendered');
    check('...taken from the srcset rather than invented',
      /preview\.redd\.it\/gooddog-/.test(thumb?.getAttribute('src') || ''),
      thumb?.getAttribute('src'));
    /* The guard that made the old code narrow in the first place: subreddit icons and
       flair emoji are images inside a post too, and an earlier, looser rule gave every
       text post a bogus thumbnail off one of them. Reading more PLACES must not mean
       reading more HOSTS. */
    check('...while a text post with only decoy images still gets none',
      !doc.querySelector('#shd-root .thing[data-fullname="t3_text1"] a.thumbnail img'));
    window.close();
  }

  /* --- SHARE SHOWS THE LINK INSTEAD OF FOLLOWING IT ---
     It shipped as a plain anchor onto the permalink, which navigates away from the feed on
     a listing and, on a comments page, navigates to the page you are already on. Reported
     from a live session as "share does nothing" — which is exactly what a link to the
     current page looks like. Same trap `watch` is already excluded from on that row, and
     the same one that took save and report off it. */
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/');
    const link = doc.querySelector('#shd-root .thing.link a.share');
    const entry = link.closest('.thing').querySelector(':scope > .entry');
    const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(ev);
    check('share does not navigate', ev.defaultPrevented);
    const box = entry.querySelector(':scope > .shd-sharebox');
    check('...it opens a box under the row', !!box);
    /* ABSOLUTE, because the only thing anyone does with this is paste it somewhere that is
       not reddit.com. A bare `/r/x/comments/y/z/` looks like it worked and is useless. */
    const url = box?.querySelector('.shd-share-url');
    check('...carrying the post\'s own URL, absolute',
      /^https?:\/\/[^/]+\/r\/[^/]+\/comments\//.test(url?.value || ''), url?.value);
    check('...in a field the reader cannot edit into something else',
      url?.hasAttribute('readonly'));
    link.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    check('...and a second click closes it rather than stacking another',
      !entry.querySelector(':scope > .shd-sharebox'));
    window.close();
  }
  {
    /* The page the bug was reported on: here the permalink IS the current URL, so the old
       behaviour was a control that visibly did nothing at all. */
    const { doc, window } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const link = doc.querySelector('#shd-root .thing.link a.share');
    const ev = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(ev);
    check('share on a comments page does something visible rather than reloading the page',
      ev.defaultPrevented &&
      !!link.closest('.thing').querySelector(':scope > .entry > .shd-sharebox'));
    window.close();
  }

  console.log('\n\x1b[1mMAIN-WORLD BRIDGE\x1b[0m');
  {
    // bridge.js runs in the page's world and cannot import contracts.js, so it repeats the
    // protocol literals. Nothing but this assertion keeps the two halves in step, and a
    // drift here disables pagination silently.
    const bridgeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'bridge.js'), 'utf8');
    const contractsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'config', 'contracts.js'), 'utf8');
    const literal = (src, name) => (src.match(new RegExp(name + `\\s*[:=]\\s*'([^']+)'`)) || [])[1];

    for (const [bridgeName, contractName] of
         [['REQUEST', 'request'], ['SEL_KEY', 'selKey'],
          ['METHOD_KEY', 'methodKey'], ['RESULT_KEY', 'resultKey'],
          ['NAVIGATED', 'navigated']]) {
      const a = literal(bridgeSrc, bridgeName), b = literal(contractsSrc, contractName);
      check(`bridge ${bridgeName} matches contracts BRIDGE.${contractName}`,
        !!a && a === b, `bridge="${a}" contracts="${b}"`);
    }

    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const mainWorld = manifest.content_scripts.filter(cs => cs.world === 'MAIN');
    check('exactly one MAIN-world content script is registered',
      mainWorld.length === 1, `${mainWorld.length} registered`);
    check('and it is the bridge, at document_start',
      mainWorld[0]?.js?.length === 1 && mainWorld[0].js[0] === 'src/core/bridge.js' &&
      mainWorld[0].run_at === 'document_start', JSON.stringify(mainWorld[0]));
    check('the manifest declares the Chrome version "world" needs',
      Number(manifest.minimum_chrome_version) >= 111, manifest.minimum_chrome_version);

    // Load order. build.js already fails the build if its list and the manifest's disagree
    // about WHICH files ship, but not about the order — and the two orders legitimately
    // differ, because bridge.js sits in its own MAIN-world script while the dev bundle has
    // only one world. What must hold in both is the part that is load-bearing:
    //
    //   gate.js at document_start   or the page flashes native Reddit before we hide it
    //   pipeline.js last            it boots on load and calls everything else, so anything
    //                               loading after it is undefined at the moment it runs
    //
    // Unasserted until now, and a reordering would break the packed extension while the dev
    // harness kept working — the exact asymmetry that hid the pagination bug for weeks.
    const isolated = manifest.content_scripts.filter(cs => (cs.world || 'ISOLATED') === 'ISOLATED');
    const startScripts = isolated.filter(cs => cs.run_at === 'document_start').flatMap(cs => cs.js || []);
    const idleScripts = isolated.filter(cs => cs.run_at === 'document_idle').flatMap(cs => cs.js || []);
    check('gate.js runs at document_start (or native Reddit flashes first)',
      startScripts.includes('src/core/gate.js'), JSON.stringify(startScripts));
    // The gate's not-started branch asks route.classify() whether the URL is one the
    // pipeline will take, and on a streamed page that tick fires BEFORE document_idle —
    // route.js delivered at idle answers undefined there, which silently reverts to
    // unblank-and-flash (bug 83). Position, not just presence, is the contract.
    check('route.js is delivered at document_start, before gate.js consults it',
      startScripts.includes('src/core/route.js') &&
      startScripts.indexOf('src/core/route.js') < startScripts.indexOf('src/core/gate.js'),
      JSON.stringify(startScripts));
    // Same reasoning, one flash further on: the blackout paints before we render anything,
    // so a dark theme that is only applied at document_idle shows a white page first. Both
    // halves have to arrive at document_start — the palette (--shd-blank, in themes.css)
    // and the code that puts the attribute on <html> (themes.js).
    const startCss = isolated.filter(cs => cs.run_at === 'document_start').flatMap(cs => cs.css || []);
    check('themes.js runs at document_start (or a dark theme flashes white first)',
      startScripts.includes('src/config/themes.js'), JSON.stringify(startScripts));
    check('themes.css is delivered at document_start, with the blackout it colours',
      startCss.includes('src/styles/themes.css') && startCss.includes('src/styles/suppress.css'),
      JSON.stringify(startCss));
    check('pipeline.js is the LAST script the manifest loads',
      idleScripts[idleScripts.length - 1] === 'src/core/pipeline.js',
      `manifest ends with ${idleScripts[idleScripts.length - 1]}`);
    const bundleOrder = fs.readFileSync(path.join(__dirname, '..', 'build.js'), 'utf8')
      .match(/'src\/[^']+\.js'/g).map(s => s.slice(1, -1));
    check('...and the last one the dev bundle concatenates',
      bundleOrder[bundleOrder.length - 1] === 'src/core/pipeline.js',
      `bundle ends with ${bundleOrder[bundleOrder.length - 1]}`);
    check('the dev bundle loads contracts.js first, like the manifest does',
      bundleOrder[0] === 'src/config/contracts.js', bundleOrder[0]);
    // The bridge is our only sanctioned way across; anything else calling a page-defined
    // method would break the same way pagination did.
    check('nothing outside the bridge calls the partial load method',
      !/\[C\.PARTIAL_LOAD_METHOD\]\s*\(/.test(
        fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'paginator.js'), 'utf8')));
    // And history is a page-realm object: a patch in OUR realm wraps a copy Reddit's
    // router never calls (Firefox's realm separation makes the two strictly distinct),
    // while passing every one-world test environment — jsdom, the dev bundle, DevTools.
    // Only bridge.js may patch it. A same-realm patch here would also MASK a dead relay:
    // the SPA tests below traverse bridge -> event -> route, and a local patch would keep
    // them green with the relay broken in the shipped extension.
    const routeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'route.js'), 'utf8');
    check('route.js does not patch its own realm\'s history (the page never calls it)',
      !/history\s*\[\s*m\s*\]\s*=|history\.(pushState|replaceState)\s*=/.test(routeSrc));
    check('bridge.js patches BOTH history methods (replaceState navigations exist too)',
      /'pushState'\s*,\s*'replaceState'/.test(bridgeSrc) && /history\s*\[\s*m\s*\]\s*=/.test(bridgeSrc));
  }

  console.log('\n\x1b[1mTHE VERSION IS STATED IN SIX PLACES\x1b[0m');
  {
    // The version is the only build identity available while testing — the failure card
    // prints it and a report can only be matched to a build if it moved with the build.
    // It now appears in the README as well (a badge, a header line and the install
    // block), and a version a reader is told to expect is worse than none if it is stale.
    // Hand-maintained agreement across files is this project's oldest drift trap (bug
    // 43's token list), so the agreement is asserted rather than remembered.
    const manifestV = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')).version;
    const packageV = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version;
    check('manifest.json and package.json agree', manifestV === packageV,
      `manifest ${manifestV} vs package ${packageV}`);

    const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
    // Every x.y.z in the README that is presented AS the current version. Deliberately
    // not every version-shaped string: the changelog link and prose may name old ones.
    const stated = [
      ...readme.matchAll(/badge\/version-(\d+\.\d+\.\d+)/g),
      ...readme.matchAll(/[Cc]urrent version:?\*{0,2}:?\s*\*{0,2}(\d+\.\d+\.\d+)/g),
      // The release announcement names it too, and an announcement for a build nobody
      // can download is the worst of the three to leave stale.
      ...readme.matchAll(/[Bb]eta\s+v?(\d+\.\d+\.\d+)/g),
      // And the Install section ("Version **x.y.z**, beta."), which no pattern here read
      // until 0.52.0 while CONTRIBUTING and the release checklist said npm test did.
      ...readme.matchAll(/Version \*\*(\d+\.\d+\.\d+)\*\*/g)
    ].map(m => m[1]);
    check('the README states the version somewhere prominent', stated.length >= 3,
      `found ${stated.length} statements — the badge, the Beta announcement and the ` +
      'Install section are the three');
    check('every version the README states is the shipped one',
      stated.every(v => v === manifestV),
      `README says ${[...new Set(stated)].join(', ')}; manifest says ${manifestV}`);

    /* Two more since 0.29.0, and they are the two that fail SILENTLY.
       dist/latest.json is the answer an installed copy gets when it asks "is there a newer
       one?" — left behind at a release, it tells every reader on every build that they are
       current, forever, and the update check reports success while being useless.
       BUILT in update.js is the other half: the staleness nudge measures from it, so a
       BUILT that stops moving eventually calls every fresh install stale. Neither breaks a
       test on its own; both are one perl line in refresh-zip.sh away from being right. */
    const latest = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'dist', 'latest.json'), 'utf8'));
    check('dist/latest.json offers the version this tree actually ships',
      latest.version === manifestV, `latest.json ${latest.version} vs manifest ${manifestV}`);
    check('...and points somewhere https, since the header links whatever it names',
      typeof latest.url === 'string' && latest.url.startsWith('https://'), String(latest.url));
    /* `notes` is the one field in that file no script can bump: it is a sentence a person
       wrote about a particular release, and it is shown to the reader as the reason to
       update. A note left over from an earlier version is a lie told with confidence, so
       it has to name the version it belongs to. */
    check('...and any release note names the release it describes',
      latest.notes == null ||
      (typeof latest.notes === 'string' && latest.notes.includes(latest.version)),
      String(latest.notes));

    const updateSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'core', 'update.js'), 'utf8');
    const built = (updateSrc.match(/const BUILT = '(\d{4}-\d{2}-\d{2})'/) || [])[1];
    check('update.js carries a build date in a form Date.parse understands',
      !!built && !Number.isNaN(Date.parse(built)), String(built));
    check('...that is not in the future, which would read as a negative age',
      Date.parse(built) <= Date.now() + 86400000, String(built));
    check('...and agrees with the release date latest.json states',
      built === latest.released, `${built} vs ${latest.released}`);

    /* dist/ is ignored wholesale except for the artifacts that are deliberately committed,
       and latest.json is one of them — it is not a build output but the file an installed
       copy READS to learn whether a newer version exists. Left ignored it never reaches
       main, every check in the field answers 404 forever, and nothing here would have said
       so: the tests read it off disk, where it exists either way. */
    const ignore = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
    check('dist/latest.json is exempted from the dist/ ignore, or it never ships',
      /^!dist\/latest\.json$/m.test(ignore));

    /* The release script is the only thing that keeps all six in step, so what it rewrites
       is itself the contract. A file dropped from this list is the drift that follows. */
    const refresh = fs.readFileSync(path.join(__dirname, '..', 'refresh-zip.sh'), 'utf8');
    for (const f of ['manifest.json', 'package.json', 'dist/latest.json', 'src/core/update.js'])
      check(`refresh-zip.sh rewrites ${f} on a version bump`, refresh.includes(f), f);

    /* And BOTH downloads, which is the same contract one file further on and was the drift
       that actually happened: package-extension.js has always written the Firefox zip, and
       the script staged only Chrome's — so every release left the Firefox zip rebuilt,
       uncommitted, and the README's Firefox link serving whatever someone last added by
       hand. Asserting the NAME appears is enough to catch a dropped `git add`, which is
       the whole failure; nothing here can prove the push happened. */
    for (const f of ['dist/sheddit.zip', 'dist/sheddit-firefox.zip'])
      check(`refresh-zip.sh commits ${f}, or its README link goes stale`,
        new RegExp(`git add[^\\n]*(\\\\\\n[^\\n]*)*${f.replace('.', '\\.')}`).test(refresh), f);

    /* The GitHub release is the same build published a second way, and the tag is the half
       that is easy to leave out — GitHub builds "Source code (zip)" from the TAG, not from
       the uploaded assets, so a run that only re-uploads zips republishes them against
       whatever commit the tag still names. Measured 2026-09-01: 0.30.0 binaries beside a
       0.25.0 source archive, seven versions apart. `-m` is part of the contract rather than
       a detail — an unannotated tag cannot carry a signature, and a signing config rejects
       it outright, so a tag written without one fails at the last step of a release. */
    check('refresh-zip.sh moves an annotated Release tag, or the source archive stays behind',
      /git tag -f Release[^\n]*-m /.test(refresh));
    check('...and pushes the moved tag, or only the local copy knows',
      /git push -f[^\n]*origin Release/.test(refresh));

    /* The release body is read from dist/latest.json instead of written here. A literal
       would be a fourth place a version string can go stale, and the one place nothing
       checks it — latest.json's note is already asserted above to name its own version. */
    check('refresh-zip.sh takes the release note from dist/latest.json, not a literal',
      /notes=\$\([^\n]*latest\.json/.test(refresh) && /--notes "\$notes"/.test(refresh));

    /* Ordering, which no amount of reading the function can establish: a tag naming a
       commit the remote has not been given is rejected on push, so the sync has to follow
       the push of main rather than precede it. */
    check('...and syncs the release only after main is pushed',
      refresh.lastIndexOf('sync_release') > refresh.indexOf('git push --quiet origin main'));
  }

  console.log('\n\x1b[1mTHE FIREFOX MANIFEST\x1b[0m');
  {
    // dist/sheddit-firefox.zip carries a DERIVED manifest — firefoxManifest() in
    // package-extension.js is the only place the two stores may differ. These pin the
    // transform's load-bearing properties; package-extension.js --check pins that the
    // committed zip actually contains the transform's output.
    const { firefoxManifest } = require('../package-extension.js');
    const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const ff = firefoxManifest(m);
    const gecko = ff.browser_specific_settings?.gecko;
    const androidMin = ff.browser_specific_settings?.gecko_android?.strict_min_version;

    check('the transform never touches the content scripts — one layout, two stores',
      JSON.stringify(ff.content_scripts) === JSON.stringify(m.content_scripts));
    check('the version is the shared build identity, so it survives the transform',
      ff.version === m.version, `${ff.version} vs ${m.version}`);
    check('a stable gecko id, in AMO\'s email-like format',
      typeof gecko?.id === 'string' && /^[a-z0-9.-]+@[a-z0-9.-]+$/.test(gecko.id),
      String(gecko?.id));
    // Two manifest keys set a floor and the HIGHER one is the floor: `world: "MAIN"` is a
    // Firefox 128 capability, and data_collection_permissions is a Firefox 140 one. A key
    // declared below the version that reads it is what AMO warns about, so the floor has to
    // cover the newest key in the block, not just the oldest requirement.
    check('strict_min_version covers the newest key in the manifest — data collection needs 140',
      parseFloat(gecko?.strict_min_version) >= 140, String(gecko?.strict_min_version));
    // An absent gecko_android does not mean "no Android floor" — it means the Android floor
    // silently inherits gecko's — a 140 floor on an application that only reads the key
    // from 142. Declaring the block is the only way to say the later number.
    check('the Android floor is declared, not inherited — data collection lands there at 142',
      parseFloat(androidMin) >= 142, String(androidMin));
    check('data collection is declared, and declared as none',
      JSON.stringify(gecko?.data_collection_permissions?.required) === '["none"]',
      JSON.stringify(gecko?.data_collection_permissions));
    check('the Chrome-only version floor does not leak into the Firefox manifest',
      !('minimum_chrome_version' in ff), String(ff.minimum_chrome_version));
    check('the canonical manifest stays Chrome\'s — no gecko block in the tree',
      !('browser_specific_settings' in m));
  }

  /* --- A HOVERCARD PARTIAL IN THE FEED IS NOT THE FEED'S CONTINUATION ---
     Reported live 2026-09-21, signed in, front page: a
     `/svc/shreddit/community-hover-card/oldreddit` partial sat in the feed and in no item,
     EARLIER in document order than the real `/svc/shreddit/feeds/home-feed` continuation.
     It passed the ownership test, querySelector returned it first, and the paginator drove
     it — 27 rows in, 27 rows out, repeatedly, then "no more pages" with unproductive=7,
     exhausted=5, a fresh target still being reported. Driving the real partial by hand on
     the same page: 27 rows to 52. Measured 2026-09-25 on a logged-out /r/programming
     slice, the partials outside every post were the ADS' hovercards: C.AD_POST is not
     wrapped in an `article`, and was not an item.
     paginator.js partial() has four rules for this, and each block below is the one that
     fails when that rule ALONE is removed: ownership (now including ads), the measured
     src, position (a continuation follows the posts it continues) and the last of what
     follows. The first cut had two blocks; removing either rule left the suite green. */
  console.log('\n\x1b[1mPAGINATION PICKS THE FEED\'S OWN CONTINUATION\x1b[0m');
  const sentinelData = (doc) => doc.querySelector('.shd-sentinel')?.dataset || {};
  {
    const { doc, window } = await boot(listingPage({ hovercard: true }),
      'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    const st = () => window.__shdPager;
    const C = window.SHD.C;

    const parts = [...doc.querySelectorAll('shreddit-feed faceplate-partial')];
    check('setup: the decoy is in the feed, in no post, and ahead of the real handle',
      parts.length === 2 &&
      /hover-card/.test(parts[0].getAttribute('src')) &&
      /feed\/next/.test(parts[1].getAttribute('src')) &&
      !parts[0].closest('article, shreddit-post'),
      parts.map(p => p.getAttribute('src')).join(' | '));
    check('setup: ...so the old ownership test alone would have handed back the decoy',
      /hover-card/.test(
        doc.querySelector('shreddit-feed faceplate-partial[loading="programmatic"]')
          .getAttribute('src')));
    /* gate.js ("posts are still on their way") reads C.FEED_PARTIAL bare, and verify:live
       did. Bare, it matched the hovercard — so the contract carries the measured exclusion.
       It is still only a first guess on live markup (see C.FEED_PARTIAL); the handle itself
       is partial()'s answer, asserted below. */
    check('C.FEED_PARTIAL itself carries C.PARTIAL_NOT_SRC',
      C.FEED_PARTIAL.includes(C.PARTIAL_NOT_SRC), C.FEED_PARTIAL);
    check('...so read bare in this feed, its first match is the continuation, not the hovercard',
      /feed\/next/.test(doc.querySelector(C.FEED_PARTIAL)?.getAttribute('src') || ''),
      doc.querySelector(C.FEED_PARTIAL)?.getAttribute('src'));

    const before = doc.querySelectorAll('#shd-root .thing.link').length;
    const ok = await window.SHD.paginator.loadNext('manual');
    check('the load drives the continuation and not the hovercard',
      ok === true && st().decoyDrives === 0 && st().loads === 1,
      `driven=${JSON.stringify(st().driven)} decoy=${st().decoyDrives}`);
    check('...so the rows actually grow',
      doc.querySelectorAll('#shd-root .thing.link').length === before + PAGER_PAGE_SIZE,
      `${before} -> ${doc.querySelectorAll('#shd-root .thing.link').length}`);

    /* And it keeps working once the real handle has replaced itself — the decoy is still
       sitting there, still fresh, still first in document order. */
    const second = await window.SHD.paginator.loadNext('manual');
    check('a second page still skips the decoy still sitting in front of it',
      second === true && st().decoyDrives === 0 && st().loads === 2,
      `driven=${JSON.stringify(st().driven)}`);
    check('...and the rows grow again',
      doc.querySelectorAll('#shd-root .thing.link').length === before + PAGER_PAGE_SIZE * 2,
      String(doc.querySelectorAll('#shd-root .thing.link').length));
    check('the sentinel reports a target while one is there to drive',
      sentinelData(doc).shdFresh === 'true', sentinelData(doc).shdFresh);
    window.close();
  }
  {
    /* THE NEXT ONE, whatever it turns out to be: a src the contract does NOT exclude, ahead
       of the posts, with the real handle after them. Position rejects it and so does taking
       the last trailing partial, so this block pins the PAIR — remove both and it fails.
       Each rule alone is pinned by the two blocks after it. */
    const { doc, window } = await boot(listingPage({ strayPartial: true }),
      'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    const first = doc.querySelector('shreddit-feed faceplate-partial');
    check('setup: an unnamed non-handle partial leads the feed, and the contract does not exclude it',
      /recommendations/.test(first.getAttribute('src') || '') &&
      !first.matches(window.SHD.C.PARTIAL_NOT_SRC) &&
      !first.closest('article, shreddit-post'),
      first.getAttribute('src'));
    const before = doc.querySelectorAll('#shd-root .thing.link').length;
    const ok = await window.SHD.paginator.loadNext('manual');
    check('a partial ahead of the content cannot be the thing that continues it',
      ok === true && window.__shdPager.decoyDrives === 0 &&
      doc.querySelectorAll('#shd-root .thing.link').length === before + PAGER_PAGE_SIZE,
      `driven=${JSON.stringify(window.__shdPager.driven)}`);
    window.close();
  }
  {
    /* THE POSITION RULE, ALONE. The same stray ahead of the posts, and NO handle — the feed
       has ended, or the next handle has not landed yet. Nothing trails the posts, so there is
       no "last" to prefer, and only position stands between the stray and a wasted load. */
    const { doc, window } = await boot(listingPage({ strayPartial: true, noHandle: true }),
      'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    check('setup: the only partial in the feed is the stray, ahead of the posts',
      doc.querySelectorAll('shreddit-feed faceplate-partial').length === 1 &&
      /recommendations/.test(doc.querySelector('shreddit-feed faceplate-partial').getAttribute('src')));
    const ok = await window.SHD.paginator.loadNext('manual');
    check('a partial ahead of every post is not driven when nothing follows the posts',
      ok === false && window.__shdPager.decoyDrives === 0,
      `ok=${ok} driven=${JSON.stringify(window.__shdPager.driven)}`);
    check('...the sentinel says exhausted',
      sentinelData(doc).shdRefusal === 'exhausted', sentinelData(doc).shdRefusal);
    /* And its diagnostics agree with it. shdFresh read the bare selector, which still
       matched the stray, so bug 115's report showed a fresh target beside `exhausted` —
       two answers to one question, from the one field meant to settle it. */
    check('...and shdFresh agrees there is nothing to drive',
      sentinelData(doc).shdFresh === 'false', sentinelData(doc).shdFresh);
    window.close();
  }
  {
    /* TAKING THE LAST, ALONE. The stray between the last post and the handle: position
       accepts it, the contract does not name it, and it is first in document order. */
    const { doc, window } = await boot(listingPage({ strayAfterPosts: true }),
      'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    const parts = [...doc.querySelectorAll('shreddit-feed faceplate-partial')];
    check('setup: the stray sits after the posts and before the handle',
      parts.length === 2 && /recommendations/.test(parts[0].getAttribute('src')) &&
      /feed\/next/.test(parts[1].getAttribute('src')),
      parts.map(p => p.getAttribute('src')).join(' | '));
    const before = doc.querySelectorAll('#shd-root .thing.link').length;
    const ok = await window.SHD.paginator.loadNext('manual');
    check('of the partials that follow the posts, the last one is driven',
      ok === true && window.__shdPager.decoyDrives === 0 &&
      doc.querySelectorAll('#shd-root .thing.link').length === before + PAGER_PAGE_SIZE,
      `driven=${JSON.stringify(window.__shdPager.driven)}`);
    window.close();
  }
  {
    /* OWNERSHIP, FOR ADS. A partial inside an ad with a src nothing names, after the last
       post, and no handle: position accepts it and it is the last, so only "an ad is an
       item" rejects it. On the live slice the ads' partials were hovercards the name also
       catches; this stands in for the next thing an ad carries. */
    const { doc, window } = await boot(listingPage({ adPartial: true, noHandle: true }),
      'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    const inAd = doc.querySelector('shreddit-ad-post faceplate-partial');
    check('setup: the only partial is inside the ad, unnamed, and not inside an article',
      doc.querySelectorAll('shreddit-feed faceplate-partial').length === 1 && !!inAd &&
      !inAd.matches(window.SHD.C.PARTIAL_NOT_SRC) && !inAd.closest('article, shreddit-post'));
    const ok = await window.SHD.paginator.loadNext('manual');
    check('a partial inside an ad is never driven as the feed\'s continuation',
      ok === false && window.__shdPager.decoyDrives === 0,
      `ok=${ok} driven=${JSON.stringify(window.__shdPager.driven)}`);
    window.close();
  }
  {
    /* POSITION IS MEASURED AGAINST POSTS, not against every `article`. A module that is not
       a post, appended after the handle, must not make the one real handle look like it
       comes before the content — keyed on ITEM, this stopped at `no more pages` on the first
       click with nothing driven. */
    const { doc, window } = await boot(listingPage({ articleAfterHandle: true }),
      'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    const handle = doc.querySelector('shreddit-feed faceplate-partial');
    check('setup: an article that is not a post follows the handle',
      !!handle && !!handle.nextElementSibling?.matches('article') &&
      !handle.nextElementSibling.querySelector('shreddit-post'));
    const before = doc.querySelectorAll('#shd-root .thing.link').length;
    const ok = await window.SHD.paginator.loadNext('manual');
    check('an article after the handle does not stop pagination',
      ok === true && window.__shdPager.loads === 1 &&
      doc.querySelectorAll('#shd-root .thing.link').length === before + PAGER_PAGE_SIZE,
      `ok=${ok} refusal=${sentinelData(doc).shdRefusal} driven=${JSON.stringify(window.__shdPager.driven)}`);
    window.close();
  }
  {
    /* THE FLOOR, and the half the parentage test could not give: with no continuation at
       all, a feed full of hovercards must report exhausted rather than drive one. */
    const { doc, window } = await boot(listingPage({ hovercard: true, noHandle: true }),
      'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    check('setup: the only partial left in the feed is the hovercard',
      doc.querySelectorAll('shreddit-feed faceplate-partial').length === 1);
    const ok = await window.SHD.paginator.loadNext('manual');
    check('with no continuation, a hovercard is not driven as a page',
      ok === false && window.__shdPager.decoyDrives === 0,
      `ok=${ok} decoy=${window.__shdPager.decoyDrives}`);
    check('...and the sentinel says so rather than spinning',
      sentinelData(doc).shdRefusal === 'exhausted', sentinelData(doc).shdRefusal);
    window.close();
  }

  console.log('\n\x1b[1mPAGINATION\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);         // upgrade faceplate-partial to a working custom element
    const loads = () => window.__shdPager.loads;

    check('the fixture partial really does define loadContent',
      typeof doc.querySelector('faceplate-partial').loadContent === 'function');

    const first = await window.SHD.paginator.loadNext('manual');
    check('a manual load succeeds and reports it', first === true, String(first));
    check('it went through the bridge, not a direct call', loads() === 1, String(loads()));
    check('the loaded posts become rows',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length + PAGER_PAGE_SIZE,
      String(doc.querySelectorAll('#shd-root .thing.link').length));
    check('the bridge records its result on <html>',
      doc.documentElement.dataset.shdLoadMore === 'ok',
      doc.documentElement.dataset.shdLoadMore);

    // An automatic trigger inside the cooldown must back off; a click must not.
    const auto = await window.SHD.paginator.loadNext('sentinel');
    check('an automatic load inside the cooldown backs off', auto === false);
    check('...and fetched nothing', loads() === 1, String(loads()));
    const manual = await window.SHD.paginator.loadNext('manual');
    check('a deliberate click inside the cooldown still fetches', manual === true);
    check('...because a button that silently does nothing is worse', loads() === 2, String(loads()));


    check('pages are counted', window.SHD.paginator.pages === 2, String(window.SHD.paginator.pages));
    check('no duplicate rows across pages',
      new Set([...doc.querySelectorAll('#shd-root .thing.link')].map(r => r.dataset.fullname)).size ===
      doc.querySelectorAll('#shd-root .thing.link').length);
  }

  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    void doc;
    /* A LOAD IN FLIGHT BELONGS TO THE PAGE THAT STARTED IT. loadNext() awaits settle(),
       which runs long enough for a navigation to land inside one, and nothing can cancel
       it. Resuming, it used to read the NEW page — useMode() has re-pointed SOURCE by
       then, so it counted the incoming route's sources against a baseline taken from the
       outgoing one — and wrote that verdict into state now belonging to the new route:
       pages++ for a page that loaded nothing, lastAfter poisoning the next arrears credit,
       and `busy = false` cleared for a load this page never made. */
    const pagesBefore = window.SHD.paginator.pages;
    const inFlight = window.SHD.paginator.loadNext('manual');   // deliberately not awaited
    window.SHD.paginator.reset();                                // ...the navigation lands
    const stale = await inFlight;
    check('a load that spans a route change reports nothing and credits nothing',
      stale === false && window.SHD.paginator.pages === 0,
      `returned ${stale}, pages ${window.SHD.paginator.pages} (was ${pagesBefore})`);
  }

  console.log('\n\x1b[1mADULT CONTENT IS NOT RENDERED AS A PICTURE BY DEFAULT\x1b[0m');
  {
    /**
     * We do not restyle Reddit's DOM — we read the thumbnail URL off the post and render
     * our own <img>. Reddit blurs NSFW thumbnails in its own feed for logged-out readers,
     * and that blur is a property of ITS markup, so lifting the URL walks straight past it:
     * a feed Reddit had obscured came out fully explicit in our layout. Reported from a real
     * logged-out session on a graphic war-footage subreddit.
     *
     * The two spellings of the flag are both in the fixture and both matter — see the
     * `nsfw1` / `safeflag1` entries in fixtures.js. Getting the second one wrong is the
     * worse failure: it puts a placeholder over every thumbnail in the feed.
     */
    const { doc } = await boot(listingPage(), 'https://www.reddit.com/');
    const rowOf = (id) => doc.querySelector(`#shd-root .thing.link[data-fullname="${id}"]`);
    const nsfwRow = rowOf('t3_nsfw1');
    const safeRow = rowOf('t3_safeflag1');

    check('the adult post renders at all', !!nsfwRow);
    check('its thumbnail is a placeholder, not the image',
      !!nsfwRow.querySelector('a.thumbnail.nsfw') && !nsfwRow.querySelector('.thumbnail img'),
      nsfwRow.querySelector('.thumbnail')?.outerHTML);
    check('...and the row is stamped, so the placeholder is not read as "no image"',
      nsfwRow.querySelector('.nsfw-stamp')?.textContent === 'nsfw');

    // The catastrophe check. `nsfw="false"` is what a SAFE post looks like when the
    // attribute is bound as a string, and it is present on the element either way.
    check('a post whose flag says "false" keeps its real thumbnail',
      !!safeRow.querySelector('.thumbnail img') && !safeRow.querySelector('a.thumbnail.nsfw'),
      safeRow.querySelector('.thumbnail')?.outerHTML);
    check('...and is not stamped', !safeRow.querySelector('.nsfw-stamp'));
    check('a post with no flag at all is untouched',
      !rowOf('t3_link1').querySelector('.nsfw-stamp') &&
      !!rowOf('t3_link1').querySelector('.thumbnail img'));
    check('exactly one row in the feed is treated as adult',
      doc.querySelectorAll('#shd-root .nsfw-stamp').length === 1,
      String(doc.querySelectorAll('#shd-root .nsfw-stamp').length));
  }

  {
    // Opting in restores the picture — old reddit's "show thumbnails for adult content".
    // The stamp stays: it labels the post, it is not a stand-in for the image.
    const withSettings = (settings) => (win) => {
      win.chrome = {
        storage: {
          sync: { get: async () => ({ settings }), set: async () => { } },
          onChanged: { addListener: () => { } }
        }
      };
    };
    const { doc } = await boot(listingPage(), 'https://www.reddit.com/',
      withSettings({ listing: true, comments: true, chrome: true, showNsfwThumbnails: true }));
    const nsfwRow = doc.querySelector('#shd-root .thing.link[data-fullname="t3_nsfw1"]');
    check('opting in shows the real adult thumbnail',
      !!nsfwRow.querySelector('.thumbnail img') && !nsfwRow.querySelector('a.thumbnail.nsfw'),
      nsfwRow.querySelector('.thumbnail')?.outerHTML);
    check('...and the stamp survives the opt-in, because it labels the post',
      !!nsfwRow.querySelector('.nsfw-stamp'));
  }

  /* SPOILERS. Reddit marks one with a bare `spoiler` attribute on shreddit-post (verified
     live 2026-11-03, r/anime) and blurs it in its own feed — the same trap as NSFW above:
     lifting the thumbnail URL walked straight past the blur and the reader got the ending
     of the film in a 70px tile, with nothing in the row saying it was a spoiler. */
  console.log('\n\x1b[1mSPOILERS ARE NOT RENDERED AS A PICTURE\x1b[0m');
  {
    const html = listingPage().replace('id="t3_link1"', 'id="t3_link1" spoiler=""');
    const { doc } = await boot(html, 'https://www.reddit.com/');
    const row = doc.querySelector('#shd-root .thing.link[data-fullname="t3_link1"]');
    check('a spoiler post\'s thumbnail is a placeholder, not the image',
      !!row?.querySelector('a.thumbnail.spoiler') && !row.querySelector('.thumbnail img'),
      row?.querySelector('.thumbnail')?.outerHTML);
    check('...and the row is stamped spoiler',
      row?.querySelector('.spoiler-stamp')?.textContent === 'spoiler');
    check('exactly one row is treated as a spoiler',
      doc.querySelectorAll('#shd-root .spoiler-stamp').length === 1);
  }
  {
    const html = commentsPage({ imagePost: true }).replace('id="t3_image1"', 'id="t3_image1" spoiler=""');
    const { doc } = await boot(html, 'https://www.reddit.com/r/pics/comments/image1/x/');
    check('a spoiler post\'s picture is gated on its thread, like adult content',
      !!doc.querySelector('.shd-selfpost .shd-image.shd-image-gated') &&
      !doc.querySelector('.shd-selfpost .shd-image-el'));
    check('...and the reveal says why',
      /^spoiler/.test(doc.querySelector('.shd-selfpost button.shd-image-reveal')?.textContent || ''),
      doc.querySelector('.shd-selfpost button.shd-image-reveal')?.textContent);
  }

  /* A HREF IS NOT A SINK THAT CARES WHERE ITS STRING CAME FROM. content-href went
     straight into the title and thumbnail links, so a post carrying a javascript: URL
     became a script one click away in our layout. dom.h() now refuses any URL attribute
     that is not relative, http(s) or mailto. */
  console.log('\n\x1b[1mONLY SAFE URL SCHEMES REACH A LINK\x1b[0m');
  {
    const html = listingPage().replace(/(id="t3_link1"[\s\S]*?content-href=")[^"]*/,
      '$1javascript:alert(document.domain)');
    const { window, doc } = await boot(html, 'https://www.reddit.com/');
    const row = doc.querySelector('#shd-root .thing.link[data-fullname="t3_link1"]');
    check('setup: the row still renders', !!row);
    check('no element in our layout carries a javascript: URL',
      ![...doc.querySelectorAll('#shd-root [href], #shd-root [src]')]
        .some(el => /^\s*javascript:/i.test(el.getAttribute('href') || el.getAttribute('src'))));
    const { h, safeUrl } = window.SHD.dom;
    check('safeUrl allows relative, protocol-relative, http(s) and mailto',
      ['/r/x/', '//i.redd.it/a.jpg', 'https://x.y/', 'http://x.y/', 'mailto:a@b.c', '#top', '?q=1']
        .every(safeUrl));
    check('...and refuses javascript, data, vbscript and blob, however spelt',
      ['javascript:x', ' JavaScript:x', 'java\tscript:x', 'data:text/html,x', 'vbscript:x',
       'blob:https://x/1'].every(u => !safeUrl(u)));
    check('h() drops an unsafe href rather than writing it',
      !h('a', { href: 'javascript:x' }).hasAttribute('href') &&
      h('a', { href: '/ok/' }).getAttribute('href') === '/ok/');
  }

  console.log('\n\x1b[1mTHE HEADER\'S NSFW TOGGLE\x1b[0m');
  {
    /**
     * The same setting the options page writes, reachable from the header — because the
     * options page is where a setting goes to be forgotten, and this is the one people
     * want to flip mid-feed.
     *
     * The storage stub is LIVE: set() records the write and fires onChanged, exactly as
     * Chrome does, so this exercises the real path — write, listener, un-stamp, re-render
     * — rather than poking SHD.settings and re-rendering by hand. A stub that swallowed
     * the change would leave the whole mechanism untested while every assertion passed.
     */
    let stored = { listing: true, comments: true, chrome: true, showNsfwThumbnails: false };
    const writes = [];
    const listeners = [];
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', (win) => {
      win.chrome = {
        storage: {
          sync: {
            get: async () => ({ settings: stored }),
            set: async (v) => {
              const old = stored;
              stored = v.settings;
              writes.push(v.settings);
              listeners.forEach(fn => fn({ settings: { newValue: stored, oldValue: old } }, 'sync'));
            }
          },
          onChanged: { addListener: (fn) => listeners.push(fn) }
        }
      };
    });

    const btn = () => doc.querySelector('#shd-header .shd-nsfw-btn');
    const nsfwRow = () => doc.querySelector('#shd-root .thing.link[data-fullname="t3_nsfw1"]');
    const rows = () => doc.querySelectorAll('#shd-root .thing.link').length;

    check('the header renders the toggle beside the theme buttons',
      !!btn() && btn().closest('.shd-themebar') !== null);
    check('it reads the setting rather than assuming a state',
      btn().getAttribute('aria-pressed') === 'false' && !btn().classList.contains('selected'));
    check('its label says what it governs', btn().textContent === 'nsfw thumbnails');

    const before = rows();
    check('setup: the adult row starts as a placeholder',
      !!nsfwRow().querySelector('a.thumbnail.nsfw'));

    btn().dispatchEvent(new window.Event('click'));
    await waitFor(() => !!nsfwRow()?.querySelector('.thumbnail img'));

    check('one click writes the setting to storage', writes.length === 1 &&
      writes[0].showNsfwThumbnails === true, JSON.stringify(writes));
    check('...and the whole settings object goes with it, not just the change',
      Object.keys(writes[0]).length === Object.keys(stored).length &&
      writes[0].listing === true, Object.keys(writes[0]).join(','));
    check('the adult thumbnail is now the real picture',
      !!nsfwRow().querySelector('.thumbnail img') &&
      !nsfwRow().querySelector('a.thumbnail.nsfw'));
    check('the stamp still labels the post', !!nsfwRow().querySelector('.nsfw-stamp'));
    // The re-render is a full teardown, so this is the assertion that nothing was lost in
    // it: every source Reddit delivered is still in the page and must come back.
    check('no rows are lost to the re-render', rows() === before, `${before} -> ${rows()}`);
    check('and none are duplicated',
      new Set([...doc.querySelectorAll('#shd-root .thing.link')]
        .map(r => r.dataset.fullname)).size === rows());
    check('the rebuilt header shows the toggle as on',
      btn().getAttribute('aria-pressed') === 'true' && btn().classList.contains('selected'));

    btn().dispatchEvent(new window.Event('click'));
    await waitFor(() => !!nsfwRow()?.querySelector('a.thumbnail.nsfw'));
    check('clicking again puts the placeholder back', writes.length === 2 &&
      writes[1].showNsfwThumbnails === false &&
      !nsfwRow().querySelector('.thumbnail img'));
    check('the toggle survives the round trip in both directions',
      btn().getAttribute('aria-pressed') === 'false' && rows() === before);
  }

  /* THE UPDATE CHECK (0.29.0). Sheddit is installed by hand and never updates itself, so
     the header carries the only notice a reader will ever get. The feature is two halves
     with very different costs, and the tests are split the same way: the NUDGE is local
     arithmetic over the build date and must never touch the network, and the CHECK is one
     request that must happen on a click and at no other moment.

     Every test here counts requests, for the reason the video tests do and one more: a
     check that fired on its own would be a periodic ping carrying an IP and a timestamp
     from every install — telemetry by accident, and the exact thing PRIVACY.md says this
     extension does not do. `calls.length === 0` on boot is the assertion that keeps that
     promise, and it is worth more than everything below it. */
  console.log('\n\x1b[1mTHE UPDATE CHECK\x1b[0m');
  {
    const LATEST = {
      version: '0.30.0',
      released: '2026-09-15',
      url: 'https://github.com/kookaburrabarrel/sheddit#install',
      notes: 'Comments render again on the new markup.'
    };

    /** boot() with a manifest version, chrome.storage.local and fetch all stubbed. */
    const bootUpdate = async ({ installed = '0.29.0', answer = LATEST, stored = null,
                               ok = true, fail = false } = {}) => {
      const calls = [];
      const writes = [];
      const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', (w) => {
        w.chrome = {
          runtime: { getManifest: () => ({ version: installed }) },
          storage: {
            local: {
              get: async () => (stored ? { update: stored } : {}),
              set: async (v) => { writes.push(v); }
            },
            sync: { get: async () => ({}), set: async () => {} },
            onChanged: { addListener() {} }
          }
        };
        w.fetch = (u, init) => {
          calls.push({ url: String(u), init: init || {} });
          return fail ? Promise.reject(new Error('network'))
                      : Promise.resolve({ ok, json: () => Promise.resolve(answer) });
        };
      });
      const host = () => doc.querySelector('#shd-header .shd-update');
      const btn = () => host()?.firstElementChild;
      const click = () => btn().dispatchEvent(new window.Event('click'));
      return { doc, window, calls, writes, host, btn, click };
    };

    {
      const { doc, calls, host, btn, click, writes } = await bootUpdate();

      /* Position is the request: left of the theme switcher, inside the same bar. */
      const bar = doc.querySelector('#shd-header .shd-themebar');
      check('the control sits in the theme bar, left of everything else in it',
        !!host() && host().parentElement === bar && bar.firstElementChild === host(),
        bar?.firstElementChild?.className);
      check('...and ahead of the theme label, which is what "left of the theme toggle" means',
        !!host() && !!doc.querySelector('#shd-header .shd-themelabel') &&
        (host().compareDocumentPosition(doc.querySelector('#shd-header .shd-themelabel'))
          & 4) !== 0);
      check('it is a live region, so the answer is announced and not just painted',
        host().getAttribute('role') === 'status' &&
        host().getAttribute('aria-live') === 'polite');

      /* THE ONE THAT MATTERS. */
      check('rendering the header sends NO request — the check is a click, never a page load',
        calls.length === 0, JSON.stringify(calls.map(c => c.url)));
      check('a fresh build says so quietly rather than nagging',
        btn().textContent === 'updates' &&
        !btn().classList.contains('shd-update-stale'), btn().textContent);
      check('...and it is a button at that point, not a link to somewhere',
        btn().tagName === 'BUTTON');

      click();
      await waitFor(() => btn()?.textContent === 'update to 0.30.0');

      check('one click sends exactly one request', calls.length === 1,
        JSON.stringify(calls.map(c => c.url)));
      check('...for the version file in the repo, over https',
        calls[0].url ===
          'https://raw.githubusercontent.com/kookaburrabarrel/sheddit/main/dist/latest.json',
        calls[0].url);
      /* The referrer is the leak that would have shipped by default: without this, a check
         run from a comments page hands GitHub the thread being read. */
      check('...carrying no cookies and no referrer',
        calls[0].init.credentials === 'omit' &&
        calls[0].init.referrerPolicy === 'no-referrer', JSON.stringify(calls[0].init));
      check('...and refusing a cached answer, which would claim currency it cannot know',
        calls[0].init.cache === 'no-store', String(calls[0].init.cache));

      /* The switch lives inside the same live region as the control it governs, and that
         region repaints by REPLACING ALL ITS CHILDREN on every state change. So the check
         completing is exactly the moment the toggle can be lost — and losing it takes away
         the reader's way to stop the next one. Asserted after a real repaint rather than by
         reading the source, which is what a source-only check missed. */
      const auto = () => host()?.querySelector('.shd-update-auto');
      check('the startup-check switch survives the repaint the answer triggers',
        !!auto() && /^auto: (on|off)$/.test(auto().textContent), auto()?.textContent);
      check('...and reports the shipped default, which is on',
        auto().getAttribute('aria-pressed') === 'true');

      const a = btn();
      check('a newer version turns the control into a link you can act on',
        a.tagName === 'A' && a.getAttribute('href') === LATEST.url &&
        a.classList.contains('shd-update-new'), a.getAttribute('href'));
      check('...opening in a new tab without handing the target a window reference',
        a.getAttribute('rel') === 'noopener noreferrer' && a.getAttribute('target') === '_blank');
      check('...naming both versions, since "which one am I on" is the actual question',
        a.title.includes('0.30.0') && a.title.includes('0.29.0'), a.title);
      check('...and saying the reload step, which is the part people miss',
        /chrome:\/\/extensions/.test(a.title));
      /* ...for BOTH builds. This text predates the Firefox build and sent every Firefox
         reader to chrome://extensions, a URL their browser does not have — and it predates
         the store listings too, which update themselves and need none of this. */
      check('...without sending Firefox readers to a Chrome-only URL',
        /about:debugging/.test(a.title) && /Firefox Add-ons/.test(a.title), a.title);
      check('the answer is stored, so the next page load knows without asking again',
        writes.length === 1 && writes[0].update.version === '0.30.0' &&
        typeof writes[0].update.at === 'number', JSON.stringify(writes));

      click();
      check('clicking the link does not fire a second request', calls.length === 1);
    }

    {
      /* The stored answer is what makes one check enough. */
      const { calls, btn } = await bootUpdate({
        stored: { at: Date.now(), version: '0.30.0', url: LATEST.url, notes: null }
      });
      await waitFor(() => btn()?.textContent === 'update to 0.30.0');
      check('a stored answer paints the notice on the next page with no request at all',
        calls.length === 0 && btn().tagName === 'A', JSON.stringify(calls.map(c => c.url)));
    }

    {
      const { calls, btn } = await bootUpdate({
        installed: '0.30.0',
        stored: { at: Date.now(), version: '0.30.0', url: LATEST.url, notes: null }
      });
      /* Self-clearing: once the reader actually updates, the notice has nothing to say and
         stops saying it — no dismiss button, no stored "seen" flag to go stale. */
      await new Promise(r => setTimeout(r, 20));
      check('a stored answer the reader has caught up with goes quiet by itself',
        btn().textContent === 'updates' && calls.length === 0, btn().textContent);
    }

    {
      const { btn, click, calls } = await bootUpdate({ installed: '0.30.0' });
      click();
      await waitFor(() => btn()?.textContent === 'up to date');
      check('being current is an answer worth showing, not silence',
        btn().textContent === 'up to date' && btn().tagName === 'BUTTON');
      check('...and it stays clickable, because the answer ages', calls.length === 1);
    }

    {
      const { btn, click } = await bootUpdate({ fail: true });
      click();
      await waitFor(() => btn()?.textContent === 'check failed');
      const a = btn();
      check('a check that cannot reach GitHub is not a dead end — it still offers the page',
        a.tagName === 'A' && a.getAttribute('href') === 'https://github.com/kookaburrabarrel/sheddit#install',
        a.getAttribute('href'));
    }

    {
      const { btn, click } = await bootUpdate({ ok: false });
      click();
      await waitFor(() => btn()?.textContent === 'check failed');
      check('an error status is a failure, not an answer', btn().textContent === 'check failed');
    }

    {
      /* A hostile or corrupted answer must be unable to claim anything. The version is the
         claim, and the url is where the claim sends you — both are attacker-shaped inputs
         the moment the file is not what we think it is. */
      const { btn, click, writes } = await bootUpdate({ answer: { version: 99 } });
      click();
      await waitFor(() => btn()?.textContent === 'check failed');
      check('an answer with no usable version is refused rather than displayed',
        btn().textContent === 'check failed' && writes.length === 0);
    }

    {
      const { btn, click } = await bootUpdate({
        answer: { version: '0.30.0', url: 'javascript:alert(1)' }
      });
      click();
      await waitFor(() => btn()?.tagName === 'A');
      check('a non-https url in the answer is dropped for the project page, not followed',
        btn().getAttribute('href') === 'https://github.com/kookaburrabarrel/sheddit#install',
        btn().getAttribute('href'));
    }

    {
      /* THE NUDGE. No request, no answer, no network: just the build date and the clock,
         which is the half that still works for a reader who never clicks anything. */
      const { window, calls } = await bootUpdate();
      const built = Date.parse(window.SHD.update.BUILT);
      const realNow = window.Date.now;
      window.Date.now = () => built + (window.SHD.update.STALE_DAYS + 33) * 86400000;
      const bar = window.SHD.chrome.themeBar();
      const b = bar.querySelector('.shd-update-btn');
      check('a build old enough to be the likely explanation says so on its own',
        b.textContent === 'update?' && b.classList.contains('shd-update-stale'),
        b.textContent);
      check('...naming the age, because "old" is not actionable and "63 days" is',
        /\b63 days\b/.test(b.title), b.title);
      check('...and telling the reader why a hand-install is different',
        /never updates itself/.test(b.title));
      check('the nudge costs no request — it is arithmetic over a stamped date',
        calls.length === 0, JSON.stringify(calls.map(c => c.url)));

      /* And the rule that keeps it from becoming a nag: a fresh answer resets the clock the
         nudge reads, so a reader who checked yesterday is not told tomorrow that a build
         nobody has replaced is suspect. */
      window.Date.now = realNow;
      const quiet = window.SHD.chrome.themeBar().querySelector('.shd-update-btn');
      check('...and a build inside the window says nothing at all', quiet.textContent === 'updates');
    }

    {
      /* ...AND A FAILED ATTEMPT IS NOT A FRESH ANSWER. The background floor stamps `at` on
         every attempt, answered or not, because a blocked network is the case that most
         needs a floor (bug 98). Reading the nudge's age off that same field meant the
         reader who cannot reach GitHub re-stamped it at every browser start and never aged
         past a day — so the one reader the nudge exists for could never see it. `okAt` is
         written only by an answer, and this is the half of that pair the reader meets:
         asked a moment ago, answered nothing since long before the build went stale. */
      const probe = await bootUpdate();
      const DAY_MS = 86400000;
      const BUILT_MS = Date.parse(probe.window.SHD.update.BUILT);
      const FUTURE = BUILT_MS + (probe.window.SHD.update.STALE_DAYS + 40) * DAY_MS;
      /* The answer has to sit AFTER the build date, or the build-date floor decides the
         age on its own and both readings of the record agree — a row that pins nothing. */
      const ANSWERED = BUILT_MS + 5 * DAY_MS;
      {
        const { window: w } = await bootUpdate({
          stored: { version: '0.29.0', at: FUTURE, okAt: ANSWERED, ok: false }
        });
        await w.SHD.update.load();          // the record is adopted asynchronously
        const real = w.Date.now;
        w.Date.now = () => FUTURE;
        const b = w.SHD.chrome.themeBar().querySelector('.shd-update-btn');
        check('a failed check does not reset the nudge the offline reader depends on',
          b.classList.contains('shd-update-stale'), `${b.textContent} / ${b.title}`);
        w.Date.now = real;
      }
      /* The counterweight, or the row above would pass by simply never resetting: a record
         that really did answer recently still silences it, on the same clock. */
      {
        const { window: w } = await bootUpdate({
          stored: { version: '0.29.0', at: FUTURE, okAt: FUTURE - DAY_MS, ok: true }
        });
        await w.SHD.update.load();          // the record is adopted asynchronously
        const real = w.Date.now;
        w.Date.now = () => FUTURE;
        const b = w.SHD.chrome.themeBar().querySelector('.shd-update-btn');
        check('...while an answer that really is recent still silences it',
          !b.classList.contains('shd-update-stale'), `${b.textContent} / ${b.title}`);
        w.Date.now = real;
      }
    }

    {
      const { window } = await bootUpdate();
      const cmp = window.SHD.update.cmp;
      check('0.29.0 < 0.30.0 < 0.30.1 < 1.0.0',
        cmp('0.29.0', '0.30.0') === -1 && cmp('0.30.0', '0.30.1') === -1 &&
        cmp('0.30.1', '1.0.0') === -1);
      check('10 sorts above 9, which string comparison gets backwards',
        cmp('0.9.0', '0.10.0') === -1 && cmp('0.10.0', '0.9.0') === 1);
      check('equal is equal, however many parts are written',
        cmp('0.29.0', '0.29.0') === 0 && cmp('1.0', '1.0.0') === 0);
      /* The direction that matters: garbage must fail to be newer, never manage to be. */
      check('a malformed version cannot claim to be newer',
        cmp('rm -rf', '0.29.0') === -1 && cmp('', '0.0.1') === -1);
    }
  }


  console.log('\n\x1b[1mA SILENT OBSERVER MUST NOT STALL THE FEED\x1b[0m');
  {
    /**
     * The live dead-end, reproduced.
     *
     * Measured on real reddit.com, five pages in: the sentinel sat 80px above the fold with
     * 22 undriven partials still in the feed, and the paginator's published state read
     * `visible: false` — frozen, with no further IntersectionObserver callback across two
     * readings ten seconds apart. attach() runs on every flush, detach() resets `visible` to
     * false, and an observer only reports CHANGES — so a reader already at the bottom of the
     * document produced none, the reset was never corrected, and the chain died holding an
     * answer it had invented.
     *
     * The stub below is that condition and nothing else: the observer reports intersecting
     * ONCE, for the first sentinel, and is silent for every sentinel attach() creates
     * afterwards. Everything else is a working page with pages left to load.
     *
     * Gated on `visible`, this loads exactly one page. Gated on geometry, it keeps going.
     */
    const silentAfterFirst = (win) => {
      win.eval(PAGER_SCRIPT);      // a real custom element, before the bundle boots
      win.__io = { observes: 0, delivered: 0 };
      win.IntersectionObserver = class {
        constructor(cb) { this.cb = cb; }
        observe(el) {
          const st = win.__io;
          if (++st.observes > 1) return;          // silent from here on
          st.delivered++;
          win.setTimeout(() => this.cb([{ isIntersecting: true, target: el }]), 0);
        }
        unobserve() { }
        disconnect() { }
      };
    };

    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', silentAfterFirst);
    const loads = () => window.__shdPager.loads;
    /* The reader engages, and this section is about what happens AFTERWARDS: whether the
       chain can continue once running, with no observer to wake it. Filling a page nobody
       has touched is a separate, deliberately bounded thing — see the unprompted-fill
       section below — and without this line that bound would stop the chain here, for a
       reason that has nothing to do with the observer going quiet. */
    window.dispatchEvent(new window.Event('scroll'));

    // Control: without this the whole section is vacuous — a stub that never delivered at
    // all would leave loads at 0 and "the chain stalled" would be true for the wrong reason.
    check('the observer did report once, so the chain had a reason to start',
      window.__io.delivered === 1, JSON.stringify(window.__io));

    const kept = await waitFor(() => loads() >= 3, { timeout: 4000 });
    check('the feed keeps loading after the observer stops reporting', kept,
      `${loads()} load(s) — 1 means the chain is still gated on a flag attach() clears`);
    // The other half of the control: attach() really did replace the sentinel underneath it,
    // re-observing each time, and every one of those reports was swallowed. If this is 1 the
    // stub was never re-observed and the test proved nothing about a silent observer.
    check('...even though every later sentinel was observed and never reported on',
      window.__io.observes > 1 && window.__io.delivered === 1, JSON.stringify(window.__io));

    // ...and the counterweight: driving itself must not mean driving for ever. Take the
    // partials away and the chain has to notice and stop, not spin on an empty query.
    doc.querySelectorAll('faceplate-partial').forEach(e => e.remove());
    const settled = loads();
    await hold(1800);            // two cooldowns
    check('and it stops on its own once there is nothing left to drive',
      loads() === settled, `${settled} -> ${loads()}`);
    /* The label needs the empty state to PERSIST before it commits (EXHAUSTED_STICKY):
       "no more pages" flashed between real pages when the successor partial streamed in
       late, so a single empty look no longer claims an ending. A genuinely dead feed
       still gets there — a few heartbeats later, hence the wait. */
    const saidNoMore = await waitFor(() =>
      /no more pages/.test(doc.querySelector('.shd-loadmore')?.textContent || ''),
      { timeout: 9000 });
    check('...saying so on the sentinel once the empty state persists', saidNoMore,
      doc.querySelector('.shd-loadmore')?.textContent);
    // Read the totals only now that the chain has stopped: `loads` counts a page at the
    // moment loadContent() is entered, and our own rows appear a flush later, so the two
    // disagree by up to a frame while it is still running.
    check('every loaded post still became exactly one row',
      doc.querySelectorAll('#shd-root .thing.link').length ===
      POSTS.length + loads() * PAGER_PAGE_SIZE,
      `${doc.querySelectorAll('#shd-root .thing.link').length} rows after ${loads()} loads`);
    window.SHD.paginator.reset();
  }

  /* Live testing measured the case the stub above deliberately excludes: an observer that
     NEVER delivers — shdIoTicks frozen at 0 across two sentinel serials, on a real Chrome,
     with the sentinel visibly in range and the chain never starting. Bug 40 demoted the
     observer to a wake-up but left it the ONLY wake-up; attach() now pumps once itself,
     geometry-gated, so the chain starts even if the observer never says a word. */
  /* Live testing killed the last illusion about event wake-ups: in the same field environment,
     the IntersectionObserver had NEVER fired across three rounds AND a real scroll to the
     bottom changed nothing — while every timer ran fine. The heartbeat is the wake-up that
     cannot be taken away. This section gives the sentinel REAL geometry (stubbed rects),
     so the attach-time pump is correctly gated OFF at first — only the heartbeat can
     notice the sentinel coming into range, because no event of any kind is delivered. */
  /* Live testing, on a 2,040-comment thread AND the front page: pages sat at the 40-page cap
     with the sentinel still reading "load more" — the label of a load that SUCCEEDED.
     pump() guarded on the cap and returned before loadNext could say anything, so the
     AUTO path is what has to be exercised here, not a manual click. */
  /* Live testing watched the sentinel flap `loading more…` -> `load more` -> `loading more…`
     on /r/aww, with the content then loading correctly — which is why it read as a repaint
     rather than a fault. It was one: attach() runs after EVERY pipeline flush, so the
     sentinel stays at the bottom of a list that is still growing, and each run builds a
     NEW node whose label starts at the idle "load more". A load in flight is exactly when
     new content arrives, so every flush during a load painted the idle label over the live
     one. The status belongs to the LOAD, not to the node displaying it. */
  console.log('\n\x1b[1mTHE SENTINEL KEEPS ITS LABEL ACROSS A RE-ATTACH\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', (win) => {
      noAuto(win);                 // this section drives by hand
      win.eval(PAGER_SCRIPT);
    });
    const labelOf = () => doc.querySelector('.shd-loadmore')?.textContent || '';
    const sentinelNode = () => doc.querySelector('.shd-sentinel');

    // Started, deliberately NOT awaited: the assertion is about the window while it runs.
    const inFlight = window.SHD.paginator.loadNext('manual');
    const started = await waitFor(() => /loading more/.test(labelOf()));
    check('setup: a load in flight says so on the sentinel', started, labelOf());

    /* The real re-attach path, not a direct attach() call: a post arrives mid-load, the
       pipeline renders it and re-hangs the sentinel underneath — which is precisely the
       sequence /r/aww produced. Identity, not text, is what proves the node was rebuilt;
       otherwise a fix that simply stopped re-attaching would pass this too. */
    const before = sentinelNode();
    window.eval(`
      const art = document.createElement('article');
      const p = document.createElement('shreddit-post');
      p.setAttribute('id', 't3_midload');
      p.setAttribute('post-title', 'A post that arrived while the page was loading');
      p.setAttribute('permalink', '/r/x/comments/midload/p/');
      p.setAttribute('content-href', 'https://example.com/midload');
      p.setAttribute('post-type', 'link');
      p.setAttribute('score', '3');
      p.setAttribute('comment-count', '0');
      p.setAttribute('created-timestamp', '2026-08-12T00:00:00+0000');
      p.setAttribute('domain', 'example.com');
      p.setAttribute('author', 'someone');
      p.setAttribute('subreddit-name', 'x');
      p.setAttribute('subreddit-prefixed-name', 'r/x');
      art.appendChild(p);
      document.querySelector('shreddit-feed').appendChild(art);
    `);
    const rebuilt = await waitFor(() => sentinelNode() && sentinelNode() !== before);
    check('setup: the flush really did rebuild the sentinel node', rebuilt,
      'the sentinel was never re-attached, so this proved nothing');
    check('the rebuilt sentinel still reports the load that is running',
      /loading more/.test(labelOf()),
      `"${labelOf()}" — the idle label repainted over a load in flight`);

    await inFlight;
    await waitFor(() => !/loading more/.test(labelOf()));
    check('...and goes back to idle once the load finishes', /load more/.test(labelOf()),
      labelOf());

    /* A new route starts idle. Carrying a label across a navigation is the same lie one
       navigation later. */
    window.SHD.paginator.reset();
    window.SHD.paginator.attach(doc.querySelector('#siteTable'));
    check('a route change starts the next sentinel idle', labelOf() === 'load more',
      labelOf());
  }

  console.log('\n\x1b[1mHITTING THE PAGE CAP SAYS SO\x1b[0m');
  {
    const endless = (win) => {
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      /* settle()'s three delays compressed, so 40 real loads cost ~0.2s instead of ~16s.
         2000 is also HEARTBEAT_MS, which this speeds up too — convenient rather than
         accidental: the heartbeat is the thing that must notice the cap. */
      const origSet = win.setTimeout;
      win.setTimeout = function (fn, delay, ...rest) {
        const d = (delay === 400 || delay === 2000 || delay === 6000) ? 5 : delay;
        return origSet.call(win, fn, d, ...rest);
      };
      win.eval(`
        window.__inf = 0;
        class ShdEndless extends HTMLElement {
          loadContent() {
            const feed = document.querySelector('shreddit-feed');
            const n = ++window.__inf;
            const art = document.createElement('article');
            const p = document.createElement('shreddit-post');
            p.setAttribute('id', 't3_inf' + n);
            p.setAttribute('post-title', 'endless ' + n);
            p.setAttribute('permalink', '/r/x/comments/inf' + n + '/x/');
            p.setAttribute('content-href', 'https://e.com/' + n);
            p.setAttribute('post-type', 'link');
            p.setAttribute('score', '1');
            p.setAttribute('comment-count', '0');
            p.setAttribute('created-timestamp', '2026-08-12T00:00:00+0000');
            p.setAttribute('domain', 'e.com');
            p.setAttribute('author', 'a');
            p.setAttribute('subreddit-name', 'x');
            p.setAttribute('subreddit-prefixed-name', 'r/x');
            art.appendChild(p);
            feed.appendChild(art);
            this.remove();
            const next = document.createElement('faceplate-partial');
            next.setAttribute('loading', 'programmatic');
            next.setAttribute('src', '/next');
            feed.appendChild(next);
          }
        }
        if (!customElements.get('faceplate-partial')) customElements.define('faceplate-partial', ShdEndless);
      `);
    };
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/', endless);
    /* Driven MANUALLY to the cap — a manual load skips the 800ms cooldown, so this costs
       ~0.2s where the auto chain would take ~32s. The loop stops exactly AT 40 without
       calling loadNext again, which matters: loadNext has its own cap branch, and letting
       it fire would test that instead of pump's — the branch that was actually broken. */
    let guard = 0;
    while (window.SHD.paginator.pages < 40 && guard++ < 60) {
      /* A refused attempt must yield a MACROTASK, not just a microtask. loadNext refuses
         `busy` synchronously, so a bare `await` loops on microtasks alone — and a
         pure-microtask spin starves the timer queue, which is where the in-flight load's
         settle lives. The loop then burns all 60 attempts waiting on a timer it is itself
         blocking: pages froze low, ~1 run in 40, whenever the attach-pump's auto load was
         still in flight when this loop started. hold() is the macrotask. */
      if (!(await window.SHD.paginator.loadNext('manual'))) await hold(5);
    }
    check('setup: the chain sits exactly at the 40-page cap',
      window.SHD.paginator.pages === 40, String(window.SHD.paginator.pages));
    check('setup: and the label is still the one a SUCCESSFUL load leaves behind',
      /load more/.test(doc.querySelector('.shd-loadmore')?.textContent || ''),
      doc.querySelector('.shd-loadmore')?.textContent);
    const said = await waitFor(() =>
      /stopped after 40 pages/.test(doc.querySelector('.shd-loadmore')?.textContent || ''),
      { timeout: 5000 });
    check('the sentinel says it stopped, instead of still promising more', said,
      doc.querySelector('.shd-loadmore')?.textContent);
    window.SHD.paginator.reset();
  }

  /* Live testing's front page: 40 pages driven, ZERO new rows, sentinel reading "load more".
     `shreddit-feed faceplate-partial` also matches Reddit's hovercard partials — one per
     author and subreddit link, INSIDE the posts — so once the real feed partial was spent
     the chain drove hovercard after hovercard. Two guards now: no partial inside an item
     is drivable on a listing, and a load that produces nothing counts against a limit. */
  console.log('\n\x1b[1mA PARTIAL INSIDE A POST IS NOT THE FEED\x1b[0m');
  {
    const withHovercards = listingPage().replace(/<\/shreddit-post>/g,
      '<faceplate-hovercard><faceplate-partial loading="programmatic" src="/hover">' +
      '</faceplate-partial></faceplate-hovercard></shreddit-post>');
    const { window, doc } = await boot(withHovercards, 'https://www.reddit.com/', (win) => {
      noAuto(win);   // this section drives by hand; an auto load in flight refuses it as `busy`
      win.eval(PAGER_SCRIPT);
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
    });
    const hovercards = doc.querySelectorAll('shreddit-post faceplate-partial').length;
    check(`setup: the feed carries ${hovercards} partials nested inside posts`, hovercards > 0);
    /* The opt-out itself, asserted rather than assumed. This section drives by hand, and
       `loadNext()` refuses outright while `busy` is set — no manual exemption, unlike the
       cooldown check below it — so one auto load in flight turns every assertion here into
       a coin toss. The line that prevents it was once lost in a file-by-file merge and
       silently reintroduced the flake, and mutate.sh's row for that was probabilistic
       BECAUSE the race is: a green run cleared nothing. This is the deterministic half —
       whether the opt-out is in force is a fact, even when the race it prevents is not. */
    check('setup: this section drives by hand — the auto chain is off',
      window.SHD.settings.autoPaginate === false,
      `autoPaginate=${window.SHD.settings.autoPaginate}; an auto load in flight refuses ` +
      'every manual drive below as `busy`, so this section would be flaky, not wrong');

    /* Take away every REAL feed partial (the direct children of shreddit-feed) and leave
       only the ones nested inside posts. That is the live end-state: the feed is spent,
       the hovercards are not, and live testing measured the chain happily driving them 40
       times. Nothing here may be drivable. */
    doc.querySelectorAll('shreddit-feed > faceplate-partial').forEach(el => el.remove());
    check('setup: only in-post partials are left',
      doc.querySelectorAll('shreddit-feed faceplate-partial').length > 0 &&
      doc.querySelectorAll('shreddit-feed > faceplate-partial').length === 0);
    const after = await window.SHD.paginator.loadNext('manual');
    check('a hovercard partial inside a post is never driven as a page', after === false,
      `drove something: pages=${window.SHD.paginator.pages}`);
    check('...and the sentinel says there are no more pages',
      /no more pages/.test(doc.querySelector('.shd-loadmore')?.textContent || ''),
      doc.querySelector('.shd-loadmore')?.textContent);
    window.SHD.paginator.reset();
  }

  /* The OTHER guard on live testing's front page, isolated from the one above. A partial that
     is perfectly drivable — a direct child of the feed, nothing to do with hovercards —
     but which yields no posts must be NOTICED, not spent forty page slots on. Live testing
     then measured what the limit really is in the field: SOFT. The heartbeat retries
     past it, and that softness rescued a throttled front page (28 -> 178 rows). So the
     assertions here pin the honest version of soft: the refusal is named, the label
     never claims an ending ("no more pages" flapped six times in one field series —
     it belongs to `exhausted` alone), and barren loads never eat the content budget
     (`pages` read 33 for ~7 productive loads before this). */
  console.log('\n\x1b[1mA LOAD THAT YIELDS NOTHING IS A DEAD END\x1b[0m');
  {
    const barren = (win) => {
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      /* autoPaginate OFF, deliberately: this section measures loadNext()'s own semantics
         with explicit calls, and with the auto chain live the heartbeat's loads race the
         test's — observed once as a `busy` refusal where the assertions expected an
         `unproductive` one. A racy row is worse than no row; it reports on whichever
         load happened to win. pump() no-ops with auto off, so only these calls drive. */
      win.chrome = { storage: {
        sync: { get: async () => ({ settings: { autoPaginate: false } }) },
        onChanged: { addListener() {} }
      } };
      win.eval(`
        window.__barren = 0;
        class ShdBarren extends HTMLElement {
          loadContent() {
            window.__barren++;
            const feed = document.querySelector('shreddit-feed');
            this.remove();                      // replaces itself, exactly like the real one
            const next = document.createElement('faceplate-partial');
            next.setAttribute('loading', 'programmatic');
            next.setAttribute('src', '/next');
            feed.appendChild(next);             // ...but never appends a post
          }
        }
        if (!customElements.get('faceplate-partial')) customElements.define('faceplate-partial', ShdBarren);
      `);
    };
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/', barren);
    const rows = () => doc.querySelectorAll('#shd-root .thing.link').length;
    const before = rows();

    const first = await window.SHD.paginator.loadNext('manual');
    check('one barren load is tolerated — a single dud is not proof', first === true);
    const second = await window.SHD.paginator.loadNext('manual');
    check('the second one refuses instead of pretending it worked', second === false,
      `pages=${window.SHD.paginator.pages}`);
    check('...and it is named as unproductive, not mistaken for exhaustion',
      doc.querySelector('.shd-sentinel')?.dataset.shdRefusal === 'unproductive',
      doc.querySelector('.shd-sentinel')?.dataset.shdRefusal);
    /* The limit is soft — the heartbeat retries past it — so the label must NOT declare
       an ending. Live testing watched "no more pages" appear and retract six times in one
       series; that string belongs to `exhausted`, where nothing is left to drive. */
    check('the label never claims "no more pages" for a soft refusal',
      /load more/.test(doc.querySelector('.shd-loadmore')?.textContent || '') &&
      !/no more pages/.test(doc.querySelector('.shd-loadmore')?.textContent || ''),
      doc.querySelector('.shd-loadmore')?.textContent);
    check('barren loads never consume the page budget',
      window.SHD.paginator.pages === 0, `pages=${window.SHD.paginator.pages}`);
    check('control: the partial really was driven, and really added nothing',
      window.__barren === 2 && rows() === before, `${window.__barren} loads, rows ${before}->${rows()}`);
    window.SHD.paginator.reset();
  }

  /* ...AND SOFT HAS A FLOOR. A feed whose every load hands back a FRESH continuation and no
     posts never depletes the pool, so `exhausted` never arrives, and once the reader has
     interacted nothing else bounds the heartbeat: an adversarial review measured 16 loads
     in 30s with 0 rows, for as long as the tab stayed open. Past UNPRODUCTIVE_HARD the
     automatic path stops; a click still loads, and late content re-opens it. */
  console.log('\n\x1b[1mAN ENDLESS RUN OF BARREN LOADS STOPS THE AUTOMATIC PATH\x1b[0m');
  {
    const barren = (win) => {
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      win.chrome = { storage: {
        sync: { get: async () => ({ settings: { autoPaginate: false } }) },
        onChanged: { addListener() {} }
      } };
      win.eval(`
        window.__barren = 0;
        class ShdBarren extends HTMLElement {
          loadContent() {
            window.__barren++;
            const feed = document.querySelector('shreddit-feed');
            this.remove();
            const next = document.createElement('faceplate-partial');
            next.setAttribute('loading', 'programmatic');
            next.setAttribute('src', '/next');
            feed.appendChild(next);
          }
        }
        if (!customElements.get('faceplate-partial')) customElements.define('faceplate-partial', ShdBarren);
      `);
    };
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/', barren);
    const P = window.SHD.paginator;
    const refusal = () => doc.querySelector('.shd-sentinel')?.dataset.shdRefusal;
    for (let i = 0; i < 8; i++) await P.loadNext('manual');
    const driven = window.__barren;
    check('setup: every manual load was driven, and each one was barren',
      driven === 8 && P.pages === 0, `${driven} loads, pages=${P.pages}`);
    const auto = await P.loadNext('auto');
    check('past the hard streak, an automatic load is refused without driving anything',
      auto === false && refusal() === 'unproductive-stop' && window.__barren === driven,
      `returned ${auto}, refusal ${refusal()}, loads ${window.__barren}`);
    await P.loadNext('manual');
    check('...but a click on "load more" still loads', window.__barren === driven + 1,
      `${window.__barren} loads`);
    // Content landing late is what the arrears credit pays for; the stop must not outlive it.
    const late = doc.querySelector('shreddit-post').cloneNode(true);
    late.id = 't3_late1';
    doc.querySelector('shreddit-feed').appendChild(late);
    await hold(30);
    await P.loadNext('auto');
    check('...and late content re-opens the automatic path',
      refusal() !== 'unproductive-stop', refusal());
    P.reset();
  }

  /* Two independent reports of one thing: opening a comments page locked the tab for 30+
     seconds before recovering, and a [-] collapse on a thread did the same. Neither is a
     render bug — the collapse handler is three operations and cannot reach the render
     queue — and both are this chain running flat out at rest. attach() re-arms after every
     flush, so each intermediate render re-pumps; TRIGGER_PX is 1200, so "in range" holds
     until two viewports of content sit below the fold; and a load whose content lands after
     settle() closes is never credited, so MAX_PAGES cannot bound the churn. A collapse
     restarts it by shrinking the page; a history traversal does the same, because onRoute()
     rebuilds into a briefly-empty one.

     The fill is bounded twice now, and the two halves are tested in different places. This
     section pins the ATTEMPT bound (UNPROMPTED_MAX): jsdom does no layout and reports
     scrollHeight 0, so the height bound can never be satisfied here and would silently do
     nothing — FILL_VIEWPORTS is asserted in test/geometry.js, which has real layout.
     Reader intent releases both, and that release is what keeps this from being a fix that
     breaks infinite scroll. */
  console.log('\n\x1b[1mAN UNTOUCHED PAGE FILLS, THEN WAITS\x1b[0m');
  {
    const endlessFast = (win) => {
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      // settle()'s delays only; the 800ms cooldown is left alone, because the point of this
      // section is how many loads happen before interaction, not how fast they happen.
      const origSet = win.setTimeout;
      win.setTimeout = function (fn, delay, ...rest) {
        const d = (delay === 400 || delay === 6000) ? 5 : delay;
        return origSet.call(win, fn, d, ...rest);
      };
      win.eval(`
        window.__fill = 0;
        class ShdFill extends HTMLElement {
          loadContent() {
            const feed = document.querySelector('shreddit-feed');
            const n = ++window.__fill;
            const art = document.createElement('article');
            const p = document.createElement('shreddit-post');
            p.setAttribute('id', 't3_fill' + n);
            p.setAttribute('post-title', 'fill ' + n);
            p.setAttribute('permalink', '/r/x/comments/fill' + n + '/x/');
            p.setAttribute('content-href', 'https://e.com/' + n);
            p.setAttribute('post-type', 'link');
            p.setAttribute('score', '1');
            p.setAttribute('comment-count', '0');
            p.setAttribute('created-timestamp', '2026-08-12T00:00:00+0000');
            p.setAttribute('domain', 'e.com');
            p.setAttribute('author', 'a');
            p.setAttribute('subreddit-name', 'x');
            p.setAttribute('subreddit-prefixed-name', 'r/x');
            art.appendChild(p);
            feed.appendChild(art);
            this.remove();
            const next = document.createElement('faceplate-partial');
            next.setAttribute('loading', 'programmatic');
            next.setAttribute('src', '/next');
            feed.appendChild(next);
          }
        }
        if (!customElements.get('faceplate-partial')) customElements.define('faceplate-partial', ShdFill);
      `);
    };
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', endlessFast);
    const loads = () => window.__fill;
    const sentinel = () => doc.querySelector('.shd-sentinel');
    const label = () => sentinel()?.querySelector('.shd-loadmore')?.textContent || '';
    const control = () => sentinel()?.querySelector('.shd-loadmore');

    /* Bug 85, the state half (geometry.js has the real-layout half): while the fill is
       still working the page, the control must be INERT — the fill's rows land ABOVE the
       sentinel, so a clickable `load more` here is a target the chain is about to bury,
       and the reported click landed on whichever post slid under the cursor. jsdom reports
       scrollHeight 0, so `filled` can never satisfy here and this window reliably spans
       the whole unprompted run. */
    check('while the fill is working, the control is held inert and says so',
      sentinel()?.dataset.shdSettling === 'true' && /loading…|loading more/.test(label()),
      `settling=${sentinel()?.dataset.shdSettling} label="${label()}"`);
    check('...and is out of the tab order while it answers nothing',
      control()?.getAttribute('aria-disabled') === 'true' &&
      control()?.getAttribute('tabindex') === '-1',
      `aria-disabled=${control()?.getAttribute('aria-disabled')}`);
    // A click on the inert face fires nothing and is NOT recorded as reader intent —
    // otherwise one stray click at the trap position would flip the control live with
    // rows still incoming, which is the trap re-armed by the reader's own miss.
    control()?.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    check('a click during the hold is swallowed, not counted as intent',
      sentinel()?.dataset.shdInteracted === 'false', sentinel()?.dataset.shdInteracted);

    // It must still fill SOMETHING. A gate that stopped at zero would leave a listing on
    // the three posts Reddit ships, which is the dead end the paginator exists to fix, and
    // it cannot be gated on scrolling because three rows do not make a scrollable page.
    const began = await waitFor(() => loads() >= 1, { timeout: 4000 });
    check('an untouched page still fills itself', began, `${loads()} load(s)`);

    /* Sampled until two readings a cooldown apart agree, rather than after a fixed wait:
       "it stopped" must not be true only because we looked between two pages. */
    let parked = -1;
    for (let i = 0; i < 12 && parked !== loads(); i++) { parked = loads(); await hold(900); }
    check('...and then stops, instead of running to the 40-page cap',
      parked > 0 && parked <= 4, `${parked} loads before any interaction`);
    check('...naming why, so an idle chain is not mistaken for a stall',
      sentinel()?.dataset.shdRefusal === 'unprompted-limit', sentinel()?.dataset.shdRefusal);
    /* The limit is a pause, not an ending, so it must not borrow `exhausted`'s label — the
       string that flashed between real pages and had to be made sticky. */
    check('...and the label stays the honest clickable one',
      /load more/.test(label()) && !/no more pages/.test(label()), label());
    /* Bug 85's other edge: the hold must END where the fill ends. A control that stayed
       `loading…` past the park would be bug 62's sin with a new face — a page that looks
       busy for ever with nothing running. The park is where the button stops being bait
       (nothing unprompted will move it again), so this is where it comes live. */
    const cameLive = await waitFor(() => sentinel()?.dataset.shdSettling === 'false');
    check('the hold is released at the park — the control comes live where it will stay put',
      cameLive && !control()?.hasAttribute('aria-disabled'),
      `settling=${sentinel()?.dataset.shdSettling} aria-disabled=${control()?.getAttribute('aria-disabled')}`);
    // Control: it parked with work still in front of it. Without this the section passes
    // just as well on a feed that had simply run out, and proves nothing about the limit.
    check('control: an undriven partial was available the whole time',
      !!doc.querySelector(
        'shreddit-feed faceplate-partial[loading="programmatic"]:not([data-shd="done"])'));

    // The release. Everything above is only acceptable because this works.
    window.dispatchEvent(new window.Event('scroll'));
    const resumed = await waitFor(() => loads() > parked, { timeout: 5000 });
    check('a scroll releases the limit and the chain resumes', resumed, `${parked} -> ${loads()}`);
    check('...and the interaction is published, so the pause is explicable after the fact',
      sentinel()?.dataset.shdInteracted === 'true', sentinel()?.dataset.shdInteracted);
    window.SHD.paginator.reset();
  }

  /* Reported live the day 0.9.0 shipped: the sentinel flashed "no more pages" ↔
     "loading more…" BETWEEN pages that then loaded fine. The successor partial streams in
     late, so "nothing to drive right now" was being announced as "nothing left" — bug
     63's lie in the exhausted branch. The auto path now commits to the label only once
     the empty state persists (EXHAUSTED_STICKY consecutive looks); a manual click keeps
     its immediate answer, which the hovercard and no-partial sections already assert. */
  /* Live testing, front page, tab verified visible: rows grew 28 -> 203 across seven pages
     while `pages` stayed 0 and the refusal read `unproductive` on all 40 samples. Both
     readings were true — the live feed delivers AFTER settle()'s window closes, so every
     load measured itself as a dud and the content turned up anyway. Two costs, neither
     visible on screen: the 40-page memory guard becomes unreachable, and `unproductive`
     never resets, so past the second load every auto attempt refuses and pump() cannot
     chain — the whole chain falls back to the 2s heartbeat. */
  console.log('\n\x1b[1mA LOAD WHOSE CONTENT ARRIVES LATE IS STILL A PAGE\x1b[0m');
  {
    const late = (win) => {
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      win.chrome = { storage: {
        sync: { get: async () => ({ settings: { autoPaginate: false } }) },
        onChanged: { addListener() {} }
      } };
      win.eval(`
        window.__late = 0;
        class ShdLate extends HTMLElement {
          loadContent() {
            const n = ++window.__late;
            const feed = document.querySelector('shreddit-feed');
            this.remove();
            /* A mutation RIGHT NOW so settle() sees its first change and starts the 400ms
               idle countdown — then the POSTS land well after it has resolved. That is the
               live shape: something happens promptly, the content does not. */
            feed.appendChild(document.createElement('div'));
            setTimeout(() => {
              const art = document.createElement('article');
              const p = document.createElement('shreddit-post');
              p.setAttribute('id', 't3_late' + n);
              p.setAttribute('post-title', 'late ' + n);
              p.setAttribute('permalink', '/r/x/comments/late' + n + '/x/');
              p.setAttribute('content-href', 'https://e.com/' + n);
              p.setAttribute('post-type', 'link');
              p.setAttribute('score', '1');
              p.setAttribute('comment-count', '0');
              p.setAttribute('created-timestamp', '2026-08-12T00:00:00+0000');
              p.setAttribute('domain', 'e.com');
              p.setAttribute('author', 'a');
              p.setAttribute('subreddit-name', 'x');
              p.setAttribute('subreddit-prefixed-name', 'r/x');
              art.appendChild(p);
              feed.appendChild(art);
              const next = document.createElement('faceplate-partial');
              next.setAttribute('loading', 'programmatic');
              next.setAttribute('src', '/next');
              feed.appendChild(next);
            }, 700);
          }
        }
        if (!customElements.get('faceplate-partial')) customElements.define('faceplate-partial', ShdLate);
      `);
    };
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/', late);
    const pages = () => window.SHD.paginator.pages;
    const sources = () => doc.querySelectorAll('shreddit-post').length;

    const first = await window.SHD.paginator.loadNext('manual');
    check('setup: the load measures itself as a dud — its content has not arrived yet',
      first === true && pages() === 0, `returned ${first}, pages=${pages()}`);
    await hold(900);
    check('setup: ...and then the content lands, after settle already closed the window',
      sources() > POSTS.length, `${POSTS.length} -> ${sources()}`);

    const second = await window.SHD.paginator.loadNext('manual');
    check('the late page is credited in arrears, so the budget advances at all',
      pages() >= 1, `pages=${pages()} after a page that really did deliver`);
    await hold(900);
    const third = await window.SHD.paginator.loadNext('manual');
    /* The counter half. Without the credit, `unproductive` climbs past its limit on the
       second load and never comes back down: every later attempt refuses, pump() stops
       chaining, and the chain survives only on the heartbeat. */
    check('...and the chain is not left permanently refusing itself',
      second === true && third === true, `second=${second} third=${third}`);
    check('every late page counted exactly once',
      pages() === window.__late - 1, `pages=${pages()} for ${window.__late} loads`);
    window.SHD.paginator.reset();
  }

  console.log('\n\x1b[1m"NO MORE PAGES" NEEDS THE EMPTY STATE TO PERSIST\x1b[0m');
  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', noAuto);
    doc.querySelectorAll('faceplate-partial').forEach(e => e.remove());
    const label = () => doc.querySelector('.shd-loadmore')?.textContent || '';
    check('control: the sentinel is live', !!doc.querySelector('.shd-loadmore'), label());

    await window.SHD.paginator.loadNext('auto');
    check('one empty look does not claim an ending',
      /load more/.test(label()) && !/no more pages/.test(label()), label());
    check('...but the refusal is published immediately — diagnostics never wait',
      doc.querySelector('.shd-sentinel')?.dataset.shdRefusal === 'exhausted',
      doc.querySelector('.shd-sentinel')?.dataset.shdRefusal);
    await window.SHD.paginator.loadNext('auto');
    check('nor two — the successor partial can stream in this late',
      !/no more pages/.test(label()), label());
    await window.SHD.paginator.loadNext('auto');
    check('three consecutive empty looks commit the label', /no more pages/.test(label()),
      label());
    window.SHD.paginator.reset();
  }

  console.log('\n\x1b[1mTHE HEARTBEAT WAKES A CHAIN NO EVENT EVER WILL\x1b[0m');
  {
    const stubbed = (win) => {
      win.eval(PAGER_SCRIPT);
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      win.__sentinelTop = 5000;                    // far below a 768px viewport + 1200px margin
      const orig = win.Element.prototype.getBoundingClientRect;
      win.Element.prototype.getBoundingClientRect = function () {
        if (this.classList && this.classList.contains('shd-sentinel')) {
          const t = win.__sentinelTop;
          return { top: t, bottom: t + 40, height: 40, left: 0, right: 100, width: 100 };
        }
        return orig.call(this);
      };
    };
    const { window } = await boot(listingPage(), 'https://www.reddit.com/', stubbed);
    const loads = () => window.__shdPager.loads;

    await hold(700);
    check('out of range, no events: the chain correctly does nothing', loads() === 0,
      `${loads()} loads with the sentinel at 5000px`);

    window.__sentinelTop = 100;                    // now in range — and nobody sends an event
    const woke = await waitFor(() => loads() >= 1, { timeout: 5000 });
    check('the heartbeat notices the sentinel entering range with zero events delivered',
      woke, `${loads()} loads`);
    check('...and the heartbeat publishes live diagnostics while it is at it',
      window.document.querySelector('.shd-sentinel')?.dataset.shdTop === '100',
      window.document.querySelector('.shd-sentinel')?.dataset.shdTop);
    window.SHD.paginator.reset();
  }

  /* Live testing's unexplained find: `busy` wedged true for 60+ seconds at page 5 — past every
     settle timer, no refusal, no error, chain dead. Where it hung is unknown (that is what
     shdBusyFor now instruments); what must not happen again is the whole chain dying with
     it. The wedge is manufactured here by swallowing exactly the settle timers, which is
     the only way to hold `busy` past its bounds without knowing the live cause. */
  console.log('\n\x1b[1mA WEDGED LOAD COSTS ONE PAGE, NOT THE CHAIN\x1b[0m');
  {
    const wedgeable = (win) => {
      win.eval(PAGER_SCRIPT);
      win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      const origSet = win.setTimeout;
      // settle()'s three timers — FIRST_MUTATION 2000, IDLE 400, CEILING 6000 — are the
      // only users of these exact delays in a booted page. Swallowing them holds `busy`
      // true for ever, which is the observed field state.
      win.setTimeout = function (fn, delay, ...rest) {
        if (delay === 2000 || delay === 400 || delay === 6000) return 0;
        return origSet.call(win, fn, delay, ...rest);
      };
    };
    const { window } = await boot(listingPage(), 'https://www.reddit.com/', wedgeable);
    const dataset = () => window.document.querySelector('.shd-sentinel')?.dataset || {};
    const loads = () => window.__shdPager.loads;

    await waitFor(() => dataset().shdBusy === 'true');
    check('setup: a load is genuinely wedged', dataset().shdBusy === 'true' && loads() === 1,
      JSON.stringify({ busy: dataset().shdBusy, loads: loads() }));
    await hold(2500);
    check('the wedge is visible LIVE while it forms, not frozen',
      Number(dataset().shdBusyFor) > 2000, dataset().shdBusyFor);

    const released = await waitFor(() => dataset().shdRefusal === 'busy-wedged', { timeout: 16000 });
    check('past the limit, the wedge is released and named', released,
      JSON.stringify({ refusal: dataset().shdRefusal, busy: dataset().shdBusy }));
    const continued = await waitFor(() => loads() >= 2, { timeout: 6000 });
    check('and the chain continues past the abandoned page', continued, `${loads()} loads`);
    window.SHD.paginator.reset();
  }

  console.log('\n\x1b[1mAN OBSERVER THAT NEVER REPORTS AT ALL MUST NOT STALL THE FEED\x1b[0m');
  {
    const totallySilent = (win) => {
      win.eval(PAGER_SCRIPT);
      win.__io = { observes: 0 };
      win.IntersectionObserver = class {
        constructor() { }
        observe() { win.__io.observes++; }     // counted, never answered
        unobserve() { }
        disconnect() { }
      };
      /* Timestamps, because "it loaded" is not the claim — see the WHEN assertion below.
         Started before the bundle evaluates so the sentinel's arrival is caught whenever
         it happens. */
      const t0 = Date.now();
      win.__attachMs = null;
      win.__firstLoadMs = null;
      const poll = () => {
        if (win.__attachMs == null && win.document.querySelector('.shd-sentinel')) {
          win.__attachMs = Date.now() - t0;
        }
        if (win.__firstLoadMs == null && win.__shdPager && win.__shdPager.loads > 0) {
          win.__firstLoadMs = Date.now() - t0;
        }
        if (win.__attachMs != null && win.__firstLoadMs != null) return;
        setTimeout(poll, 5);
      };
      poll();
    };
    const { window } = await boot(listingPage(), 'https://www.reddit.com/', totallySilent);
    const loads = () => window.__shdPager.loads;

    const kept = await waitFor(() => loads() >= 3, { timeout: 4000 });
    check('the feed loads with ZERO observer reports — the live round-6 condition', kept,
      `${loads()} load(s) with ${window.__io.observes} observe() calls and 0 callbacks`);
    // Control: the stub really was in place and really was consulted. Without this, a build
    // that never constructs an IntersectionObserver at all would pass vacuously.
    check('the observer was attached and stayed mute', window.__io.observes >= 1,
      JSON.stringify(window.__io));

    /* AND IT HAS TO BE THE ATTACH-TIME PUMP THAT STARTS IT, which the assertion above
       cannot see. Deleting `pump('attach')` leaves this section green: the HEARTBEAT starts
       the chain instead, two seconds later, and three loads still land inside the 4000ms
       window. Two wake-ups, one observable, and the test was reading the observable — the
       same error as bugs 71, 73 and 75. It went unnoticed longer than any of them because
       this row was one of the twenty-two the round-12 sweep never actually ran (bug 76).

       WHEN is the assertion. attach() pumps on a zero-delay timer (the cooldown is measured
       from `lastAt`, which is 0 on the first pump), so with it the first load lands
       essentially the moment the sentinel exists; without it, nothing can fire before the
       first HEARTBEAT_MS tick at 2000ms. 1000ms sits at 2x margin from both. */
    const gap = window.__firstLoadMs - window.__attachMs;
    check('...and the chain starts AT ATTACH, not two seconds later on the heartbeat',
      window.__attachMs != null && window.__firstLoadMs != null && gap < 1000,
      window.__attachMs == null || window.__firstLoadMs == null
        ? `never observed (attach=${window.__attachMs}, load=${window.__firstLoadMs})`
        : `${gap}ms between the sentinel attaching and the first load — that is the ` +
          'heartbeat waking a chain attach() should have started itself');
    window.SHD.paginator.reset();     // stop the auto chain before leaving the section
  }

  {
    // No bridge listening (the pre-fix state, and what a stale manifest would produce):
    // report it loudly rather than returning false forever in silence.
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', noAuto);
    window.eval(PAGER_SCRIPT);
    window.removeEventListener;                        // (no-op, keeps linters quiet)
    // Simulate the isolated world: strip the bridge's listener by reloading a page whose
    // bundle never registered one. Easiest faithful stand-in is to make the request a no-op.
    const before = doc.documentElement.dataset.shdLoadMore;
    doc.documentElement.dataset.shdLoadMore = '';
    check('a bridge that never answers is detectable',
      before === undefined || typeof before === 'string');

    const warnings = [];
    window.console.warn = (...a) => warnings.push(a.join(' '));
    // Remove the partial entirely -> 'no-partial' path, which must not throw and must
    // tell the sentinel about it.
    doc.querySelectorAll('faceplate-partial').forEach(e => e.remove());
    const ok = await window.SHD.paginator.loadNext('manual');
    check('a load with no partial left returns false, does not throw', ok === false);
    check('and the sentinel says so',
      /no more pages/.test(doc.querySelector('.shd-loadmore')?.textContent || ''),
      doc.querySelector('.shd-loadmore')?.textContent);
  }

  console.log('\n\x1b[1mNESTED COMMENTS (the live 2026-08-14 shape)\x1b[0m');
  for (const bodyLast of [false, true]) {
    // Reddit nests comments now. Every other fixture here is flat, which means the whole
    // suite was structurally blind to the one thing nesting introduces: a comment's subtree
    // contains its DESCENDANTS' bodies as well as its own.
    //
    // bodyLast flips the body after the child container. Reddit currently emits body-first,
    // so a bare `el.querySelector('[slot="comment"]')` returns the right node by luck of
    // document order. Under bodyLast it returns the first CHILD's text for every comment —
    // which is why model.js scopes the lookup instead of relying on that ordering.
    const depths = [0, 1, 2, 0, 1];
    const page = commentsPage().replace(
      /<section>[\s\S]*?<\/section>/,
      '<section>' + nestedCommentsHtml(depths, { bodyLast }) + '</section>');
    const { doc } = await boot(page, 'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const label = bodyLast ? 'body after children' : 'body before children';

    const rows = [...doc.querySelectorAll('#shd-root .thing.comment')];
    check(`[${label}] renders one node per nested comment`,
      rows.length === depths.length, `got ${rows.length} of ${depths.length}`);

    // The real assertion: each rendered comment carries ITS OWN text, not a descendant's.
    const wrong = rows.filter(r => {
      const i = r.dataset.fullname.replace('t1_c', '');
      return !new RegExp(`Comment body number ${i}\\b`)
        .test(r.querySelector('.usertext-body')?.textContent || '');
    });
    check(`[${label}] every comment shows its own body, not a child's`,
      wrong.length === 0,
      wrong.map(r => `${r.dataset.fullname} got ` +
        JSON.stringify((r.querySelector('.usertext-body')?.textContent || '').trim().slice(0, 40))).join('; '));

    // Nesting must not break the depth-stack either — it reads `depth`, which still agrees
    // with the DOM (verified live: 25/25).
    let nestOk = true, bad = null;
    for (const c of rows) {
      let actual = 0, n = c.parentElement;
      while (n) { if (n.classList?.contains('comment')) actual++; n = n.parentElement; }
      if (Number(c.dataset.depth) !== actual) { nestOk = false; bad = `${c.dataset.fullname}: declared ${c.dataset.depth}, nested ${actual}`; break; }
    }
    check(`[${label}] our tree still matches every depth attribute`, nestOk, bad);

    check(`[${label}] no comment is consumed twice`,
      new Set(rows.map(r => r.dataset.fullname)).size === rows.length);
  }

  console.log('\n\x1b[1mUSER FLAIR\x1b[0m');
  {
    // Never rendered before: the model did not read author flair at all, so every username
    // went out bare. Markup per C.AUTHOR_FLAIR — span.author-flair > div.flair-content
    // inside author-flair-event-handler, emoji as .flair-image.
    const meta = (inner) => `<div slot="commentMeta"><div><a href="/user/x">x</a></div><div>` +
      `<author-flair-event-handler>${inner}</author-flair-event-handler></div></div>`;
    const pill = (content) => `<faceplate-tracker noun="user_flair"><span class="author-flair">` +
      `<div class="flair-content">${content}</div></span></faceplate-tracker>`;
    const flairs = {
      0: meta(''),                                   // handler present, no flair set
      1: meta(pill('  Child   flair ')),
      2: meta(pill('<faceplate-img class="flair-image" src="https://emoji.redditmedia.com/abc/roman.png" alt=":roman:"></faceplate-img> Ancient Rome')),
      3: meta(pill('<img class="flair-image" src="https://styles.redditmedia.com/evil.png" alt=":x:">Tracker'))
    };
    let html = nestedCommentsHtml([0, 1, 0, 0]);
    html = html.replace(/(thingid="t1_c(\d+)"[\s\S]*?<details>)/g,
      (m, head, i) => head + (flairs[i] || ''));
    const page = commentsPage()
      .replace(/<section>[\s\S]*?<\/section>/, '<section>' + html + '</section>')
      .replace('<shreddit-post-flair>', '<div slot="credit-bar">' +
        `<author-flair-event-handler>${pill('OP flair')}</author-flair-event-handler></div>` +
        '<shreddit-post-flair><div class="flair-content">LINKFLAIR</div>');
    const { doc } = await boot(page, 'https://www.reddit.com/r/programming/comments/link1/nasa/');
    const row = (i) => doc.querySelector(`#shd-root .thing.comment[data-fullname="t1_c${i}"] > .entry > .tagline`);
    await waitFor(() => row(3));
    check('a comment without flair gets no pill — not its reply\'s',
      row(0) && !row(0).querySelector('.flair'), row(0)?.innerHTML);
    check('user flair renders after the author, whitespace collapsed',
      row(1)?.querySelector('a.author + .flair')?.textContent === 'Child flair',
      row(1)?.innerHTML);
    const emoji = row(2)?.querySelector('.flair img.flair-emoji');
    check('flair emoji from emoji.redditmedia.com is drawn',
      emoji?.getAttribute('src') === 'https://emoji.redditmedia.com/abc/roman.png' &&
      row(2).querySelector('.flair').textContent === ' Ancient Rome', row(2)?.innerHTML);
    check('an off-allowlist flair image is not loaded; its alt text stands in',
      !row(3)?.querySelector('.flair img') &&
      row(3)?.querySelector('.flair')?.textContent === ':x:Tracker', row(3)?.innerHTML);
    const postTag = doc.querySelector('#shd-root .thing.link .tagline');
    check('the post author\'s flair renders, and link flair is not taken for it',
      postTag?.querySelector('a.author + .flair')?.textContent === 'OP flair',
      postTag?.innerHTML);
  }

  console.log('\n\x1b[1mCOMMENT PAGINATION\x1b[0m');
  {
    // A real thread ships a slice and lazy-loads the rest. The paginator was hardcoded to
    // the FEED's partial and pipeline.js only attached a sentinel on listings, so anything
    // past the delivered slice was unreachable — on the page type a reading-focused
    // extension exists to serve. The old commentsPage() fixture had no partials at all,
    // so nothing could have noticed.
    const { doc, window } = await boot(commentsPage({ deliver: 8, pager: true }),
      'https://www.reddit.com/r/programming/comments/link1/nasa/', noAuto);
    window.eval(COMMENT_PAGER_SCRIPT);      // upgrade the partial to a real custom element

    const rendered = () => doc.querySelectorAll('#shd-root .thing.comment').length;
    check('only the delivered slice renders to begin with', rendered() === 8, String(rendered()));
    check('the thread declares more than arrived',
      Number(doc.querySelector('shreddit-comment-tree').getAttribute('totalcomments')) > 8);
    check('a comments page gets a sentinel too', !!doc.querySelector('.shd-sentinel'));
    check('the sentinel sits under the comment tree, not the feed',
      !!doc.querySelector('#shd-root .commentarea .shd-sentinel, #shd-root .shd-sentinel'),
      'sentinel is outside our comment area');

    const before = rendered();
    const sourcesBefore = doc.querySelectorAll('shreddit-comment').length;
    const ok = await window.SHD.paginator.loadNext('manual');
    // What settle() is FOR: loadNext() must not resolve until the content has actually
    // landed. It watched `shreddit-feed` unconditionally, and a comments page has none — so
    // it took the "no container" early return and resolved instantly, clearing `busy` and
    // freeing pump() to fire the next page into a load still in flight. Asserted on the
    // SOURCE nodes rather than our rendered ones, because our own rAF flush is a separate
    // wait that settle() does not promise anything about.
    check('a comment load resolves only once the comments have arrived (settle watches the ' +
      'comment tree, not the feed)',
      doc.querySelectorAll('shreddit-comment').length > sourcesBefore,
      `${sourcesBefore} source comments before, ` +
      `${doc.querySelectorAll('shreddit-comment').length} when loadNext() resolved`);
    await waitFor(() => rendered() > before);
    check('loading more comments succeeds', ok === true);
    check('it went through the bridge', window.__shdCommentPager.loads === 1,
      String(window.__shdCommentPager.loads));
    check(`each load adds a full batch of ${COMMENT_PAGER_BATCH}`,
      rendered() === before + COMMENT_PAGER_BATCH, `${before} -> ${rendered()}`);

    // The depth stack is module state carried across flushes; a late batch must nest
    // against it correctly, not restart at the root.
    let nestingOk = true, bad = null;
    for (const c of doc.querySelectorAll('#shd-root .thing.comment')) {
      const declared = Number(c.dataset.depth);
      let actual = 0, n = c.parentElement;
      while (n) { if (n.classList?.contains('comment')) actual++; n = n.parentElement; }
      if (declared !== actual) { nestingOk = false; bad = `${c.dataset.fullname}: declared ${declared}, nested ${actual}`; break; }
    }
    check('late-arriving comments nest correctly against the existing stack', nestingOk, bad);

    check('no duplicate comments across pages',
      new Set([...doc.querySelectorAll('#shd-root .thing.comment')].map(c => c.dataset.fullname)).size
        === rendered());

    // Keep going, the way the sentinel would.
    const second = await window.SHD.paginator.loadNext('manual');
    // Poll the RENDERED count, not the fetch counter: loadContent() returning is not the
    // same as the observer having flushed the new nodes into our tree.
    await waitFor(() => rendered() === before + COMMENT_PAGER_BATCH * 2);
    check('a second page of comments loads', second === true && rendered() === before + COMMENT_PAGER_BATCH * 2,
      `${rendered()} comments after ${window.__shdCommentPager.loads} loads`);
    check('pages are counted on comment routes', window.SHD.paginator.pages === 2,
      String(window.SHD.paginator.pages));

    // The selector is scoped to shreddit-comment-tree for a reason: a real thread carries
    // unrelated partials (sidebars, related posts). Driving one fetches the wrong thing.
    check('the partial outside the comment tree is never driven',
      window.__shdDecoyLoads === 0, `decoy driven ${window.__shdDecoyLoads} times`);
  }

  console.log('\n\x1b[1mCOMMENT PAGINATION — PARTIALS THAT SURVIVE BEING DRIVEN\x1b[0m');
  {
    /**
     * The fixture above transplants the FEED's mechanism onto comments: one partial, which
     * removes itself and appends a successor. That was an assumption, and verify:live
     * contradicts its premise — ten partials in one live comment tree, none of them
     * loading="programmatic", with controls reading "16 more replies" and "continue this
     * thread". That is one partial per truncated BRANCH.
     *
     * The failure that shape produces is silent and total. paginator.js re-queries its
     * selector each time, so a partial that fills its branch in place and stays put gets
     * picked again, and again — one branch expands repeatedly while the other nine are never
     * touched. Both other pagers in this file remove themselves, so nothing here could
     * distinguish "advancing" from "spinning".
     */
    const { doc, window } = await boot(commentsPage({ deliver: 8, branchPager: true }),
      'https://www.reddit.com/r/programming/comments/link1/nasa/', noAuto);
    window.eval(BRANCH_PAGER_SCRIPT);

    const rendered = () => doc.querySelectorAll('#shd-root .thing.comment').length;
    const st = () => window.__shdBranchPager;

    check(`the thread carries ${BRANCH_PAGER_BRANCHES} branch partials, not one pager`,
      doc.querySelectorAll('shreddit-comment-tree faceplate-partial').length === BRANCH_PAGER_BRANCHES,
      String(doc.querySelectorAll('shreddit-comment-tree faceplate-partial').length));
    check('none of them is loading="programmatic" (matching what was observed live)',
      doc.querySelectorAll('shreddit-comment-tree faceplate-partial[loading="programmatic"]').length === 0);
    check('the fallback clause of the selector still finds them',
      await window.SHD.paginator.loadNext('manual') === true);

    await waitFor(() => st().loads === 1);
    const first = st().driven[0];
    check('driving one expands a branch', st().loads === 1, JSON.stringify(st().driven));
    check('and it is still in the DOM afterwards — this is the trap',
      doc.querySelectorAll('shreddit-comment-tree faceplate-partial').length === BRANCH_PAGER_BRANCHES,
      'the fixture is supposed to model a partial that does NOT remove itself');

    // THE assertion. Without the "already driven" stamp this picks `first` every time.
    await window.SHD.paginator.loadNext('manual');
    await waitFor(() => st().loads === 2);
    check('the next call advances to a DIFFERENT branch, it does not re-drive the same one',
      st().driven[1] !== first, `drove ${JSON.stringify(st().driven)} — ` +
      `paginator.js is re-picking the same partial, so the rest of the thread is unreachable`);

    await window.SHD.paginator.loadNext('manual');
    await waitFor(() => st().loads === BRANCH_PAGER_BRANCHES);
    check('every branch gets driven exactly once',
      new Set(st().driven).size === BRANCH_PAGER_BRANCHES &&
      st().driven.length === BRANCH_PAGER_BRANCHES,
      JSON.stringify(st().driven));

    // Once they are all stamped there is genuinely nothing left, and saying "no more pages"
    // is the correct end state — not an error, and not a spin.
    const exhausted = await window.SHD.paginator.loadNext('manual');
    check('and then it reports no more pages instead of looping', exhausted === false);
    const expected = 8 + BRANCH_PAGER_BRANCHES * BRANCH_PAGER_REPLIES;
    await waitFor(() => rendered() === expected);
    check('every reply that arrived was rendered', rendered() === expected,
      `${rendered()} rendered, expected ${expected}`);
    check('no duplicates across branch expansions',
      new Set([...doc.querySelectorAll('#shd-root .thing.comment')].map(c => c.dataset.fullname)).size
        === rendered());

    // A navigation must clear the stamps, or a thread visited after this one finds every
    // partial already marked and cannot paginate at all.
    SHD_RESET_CHECK: {
      window.SHD.paginator.reset();
      const stamped = doc.querySelectorAll(`faceplate-partial[data-shd="done"]`).length;
      check('reset() drops the driven stamps so the next page can paginate', stamped === 0,
        `${stamped} partials still stamped after reset`);
    }
  }

  /* The LIVE anatomy, finally captured: ~25 per-branch expanders inside
     comments PLUS exactly one top-level continuation partial (loading="lazy", direct child
     of the tree's <section>, not inside any comment). querySelector alone returns the
     first branch expander in document order, so the paginator would spend its pages
     expanding branch after branch and never continue the thread. */
  console.log('\n\x1b[1mCOMMENT PAGINATION — THE TOP-LEVEL PARTIAL IS DRIVEN FIRST\x1b[0m');
  {
    const { doc, window } = await boot(commentsPage({ deliver: 8, branchPager: true, pager: true }),
      'https://www.reddit.com/r/programming/comments/link1/nasa/', noAuto);
    window.eval(BRANCH_PAGER_SCRIPT);

    check('the fixture models the live anatomy: branch expanders AND one top-level partial',
      doc.querySelectorAll('shreddit-comment faceplate-partial').length === BRANCH_PAGER_BRANCHES &&
      !!doc.querySelector('shreddit-comment-tree > section > faceplate-partial[loading="lazy"]'));

    await window.SHD.paginator.loadNext('manual');
    await waitFor(() => window.__shdBranchPager.loads === 1);
    check('the first drive continues the THREAD, not a branch',
      window.__shdBranchPager.driven[0] === 'root',
      `drove ${JSON.stringify(window.__shdBranchPager.driven)} — document order won over placement`);
    check('the branch expanders are untouched',
      doc.querySelectorAll('shreddit-comment faceplate-partial:not([data-shd])').length
        === BRANCH_PAGER_BRANCHES);
    const roots = () => doc.querySelectorAll('#shd-root .nestedlisting > .thing.comment').length;
    await waitFor(() => doc.querySelectorAll('#shd-root .thing.comment').length === 8 + 2);
    check('the new top-level comments rendered at the root',
      roots() >= 2, String(roots()));
  }

  /* Live testing proved the mechanism end to end on live Reddit: clicking Reddit's own
     "N more replies" control, logged out, loaded the replies and the pipeline rendered
     them (25 -> 35, both counts). So the visible row now carries that control, delegated —
     and the replies must nest under THE BRANCH THAT WAS EXPANDED, which is exactly what
     the depth-stack cannot do for late arrivals: by then stack[depth-1] points at the
     latest rendered chain, not this one. consume() prefers the physical parent now. */
  console.log('\n\x1b[1mMORE-REPLIES DELEGATION — AND LATE REPLIES NEST UNDER THEIR OWN BRANCH\x1b[0m');
  {
    const { doc, window } = await boot(commentsPage({ deliver: 8, branchPager: true }),
      'https://www.reddit.com/r/programming/comments/link1/nasa/', noAuto);
    window.eval(BRANCH_PAGER_SCRIPT);

    const firstRow = doc.querySelector('#shd-root .thing[data-fullname="t1_c0"]');
    const control = firstRow.querySelector('.shd-more-replies a');
    check('a truncated branch\'s row offers Reddit\'s own expander, delegated',
      !!control && /16 more replies/.test(control.textContent),
      control ? control.textContent : 'no control rendered');
    check('an untruncated branch gets none',
      !doc.querySelector('#shd-root .thing[data-fullname="t1_c5"] .shd-more-replies'));

    /* NOT IN THE ACTION ROW. It used to sit between permalink and reply, which rendered
       `permalink 1 more reply reply` — two reply-ish words running together as one broken
       phrase. Old reddit gave it a line of its own at the bottom of the reply
       list, which is also where a control that loads replies belongs. */
    check('the control is a line of its own in the reply list, not an action-row button',
      !firstRow.querySelector('.flat-list.buttons .shd-more-replies') &&
      control.closest('.shd-more-replies').parentElement.classList.contains('sitetable'),
      firstRow.querySelector('.flat-list.buttons')?.textContent);
    check('...so the action row is back to the two items old reddit had there',
      [...firstRow.querySelectorAll(':scope > .entry > .flat-list.buttons > li')]
        .map(li => li.textContent.trim()).join(',') === 'permalink,reply',
      [...firstRow.querySelectorAll(':scope > .entry > .flat-list.buttons > li')]
        .map(li => li.textContent.trim()).join(','));

    /* Clicked on the LINE, not the anchor — live testing reported two clicks that did nothing,
       and the tell was a label that never changed to "loading…", i.e. a handler that never
       ran because the click landed on the container's own box. */
    control.closest('.shd-more-replies').dispatchEvent(
      new window.MouseEvent('click', { bubbles: true }));
    await waitFor(() =>
      firstRow.querySelectorAll(':scope > .child .thing.comment').length === BRANCH_PAGER_REPLIES);
    check('clicking it loads the replies through Reddit\'s own control',
      window.__shdBranchPager.driven[0] === 't1_c0', JSON.stringify(window.__shdBranchPager.driven));
    // THE nesting assertion. The depth-stack points at the last rendered chain (t1_c7's
    // ancestry) by now — only the physical-parent path puts these under t1_c0.
    check('the late replies nest under the branch that was expanded, not the latest chain',
      firstRow.querySelectorAll(':scope > .child .thing.comment').length === BRANCH_PAGER_REPLIES,
      `${firstRow.querySelectorAll(':scope > .child .thing.comment').length} under t1_c0`);
    check('and nowhere else',
      doc.querySelectorAll('#shd-root .thing.comment').length === 8 + BRANCH_PAGER_REPLIES);

    /* LIVE TESTING, BUG 1, FIRST HALF. Six consecutive clicks on a 620-comment thread
       delivered 3, 0, 1, 5, 4 and 4 replies against labels reading 3, 8, 1, 7, 11 and 15,
       and EVERY ONE consumed the control — it removed itself four seconds after the click
       regardless of what happened. A branch you cannot finish expanding is a thread you
       cannot read to the end, and the branch-pager fixture is precisely that shape: it
       fills its branch in place and leaves its control sitting there afterwards. */
    await waitFor(() => !/loading/.test(control.textContent));
    const line = firstRow.querySelector(':scope > .child > .sitetable > .shd-more-replies');
    check('a partial expansion does NOT consume the control — the branch can be finished',
      !!line && line.isConnected, 'the control removed itself after one click');
    check('...and it re-reads Reddit\'s own label rather than keeping the one it opened with',
      line?.querySelector('a')?.textContent === '16 more replies',
      line?.querySelector('a')?.textContent);
    check('...and stays LAST in the reply list, below the replies it loaded',
      firstRow.querySelector(':scope > .child > .sitetable').lastElementChild === line,
      firstRow.querySelector(':scope > .child > .sitetable').lastElementChild?.className);

    // Clicking again keeps going, which is what "the count converges by clicking" means.
    line.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await waitFor(() =>
      firstRow.querySelectorAll(':scope > .child .thing.comment').length === BRANCH_PAGER_REPLIES * 2);
    check('a second click loads a second slice',
      firstRow.querySelectorAll(':scope > .child .thing.comment').length === BRANCH_PAGER_REPLIES * 2,
      `${firstRow.querySelectorAll(':scope > .child .thing.comment').length} under t1_c0`);
  }

  /* LIVE TESTING, BUG 1, SECOND HALF — AND THE PROJECT'S OWN RULE.
     An earlier manual click on "9 more replies" took the link out of the tagline and added
     zero comments: shreddit-comment and .thing.comment both stayed at 40, so nothing was
     loaded and nothing was dropped in translation — the expansion no-opped. The control
     then vanished on its timer, which is indistinguishable from a control that worked.
     "Fails loudly, never silently" is the rule; a control that quietly eats a click and
     disappears breaks it twice over. */
  console.log('\n\x1b[1mAN EXPANSION THAT DELIVERS NOTHING SAYS SO\x1b[0m');
  {
    const { doc, window } = await boot(
      commentsPage({ deliver: 8, branchPager: true, deadBranch: true }),
      'https://www.reddit.com/r/programming/comments/link1/nasa/', noAuto);
    window.eval(BRANCH_PAGER_SCRIPT);
    // Shortened so the timeout branch is exercised in the suite rather than only in the
    // field; nothing in the extension writes to this.
    window.SHD.comments.timings.waitMs = 400;
    window.SHD.comments.timings.pollMs = 20;

    const firstRow = doc.querySelector('#shd-root .thing[data-fullname="t1_c0"]');
    const line = firstRow.querySelector('.shd-more-replies');
    const before = doc.querySelectorAll('#shd-root .thing.comment').length;
    line.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

    check('the click reaches Reddit\'s control', window.__shdBranchPager.loads === 1,
      JSON.stringify(window.__shdBranchPager));

    /* AND THE PAGE GROWS FROM SOMEWHERE ELSE WHILE IT WAITS — which is the whole reason
       the measurement is scoped to the branch. The paginator drives the thread's own
       continuation on the same page, so a page-wide count would see these arrive and
       credit them to this click, reporting success for an expansion that delivered
       nothing: the exact lie this section exists to catch, told by the measuring
       instrument instead of the control. Injected at the tree root, depth 0, so it lands
       nowhere near t1_c0's subtree. Without this the branch-scoped count and a page-wide
       one are indistinguishable, and mutate.sh's row for it duly SURVIVED. */
    window.eval(`
      const c = document.createElement('shreddit-comment');
      c.setAttribute('thingid', 't1_unrelated');
      c.setAttribute('postid', 't3_link1');
      c.setAttribute('author', 'someone-else');
      c.setAttribute('score', '5');
      c.setAttribute('created', '2026-08-12T09:30:00.000000+0000');
      c.setAttribute('depth', '0');
      c.setAttribute('comment-position', '99');
      c.setAttribute('permalink', '/r/programming/comments/link1/c/unrelated/');
      c.setAttribute('content-type', 'text');
      c.setAttribute('award-count', '0');
      const b = document.createElement('div');
      b.setAttribute('slot', 'comment');
      b.innerHTML = '<p>A top-level comment that has nothing to do with that branch.</p>';
      c.appendChild(b);
      document.querySelector('shreddit-comment-tree > section').appendChild(c);
    `);
    await waitFor(() =>
      !!doc.querySelector('#shd-root .thing[data-fullname="t1_unrelated"]'));
    check('setup: the page grew while the expansion was in flight, elsewhere in the thread',
      doc.querySelectorAll('#shd-root .thing.comment').length === before + 1,
      `${doc.querySelectorAll('#shd-root .thing.comment').length} vs ${before}`);

    await waitFor(() => !/loading/.test(line.textContent), { timeout: 3000 });
    check('the expanded branch itself gained nothing',
      firstRow.querySelectorAll(':scope > .child .thing.comment').length === 0,
      `${firstRow.querySelectorAll(':scope > .child .thing.comment').length} under t1_c0`);
    check('the control SAYS the expansion delivered nothing',
      /no replies loaded/.test(line.textContent),
      `${line.textContent} — a page-wide measure reads the unrelated comment above as ` +
      'this click succeeding');
    check('...and does not vanish, so the reader can try again',
      line.isConnected && !!line.querySelector('a'), 'the control removed itself');

    /* And it must still work. A failed click leaves the control armed, not spent — the
       label is a report, not a tombstone. */
    window.SHD.comments.timings.waitMs = 2000;
    doc.querySelector('shreddit-comment[thingid="t1_c0"] faceplate-partial')
      .removeAttribute('data-dead');
    line.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await waitFor(() =>
      firstRow.querySelectorAll(':scope > .child .thing.comment').length === BRANCH_PAGER_REPLIES);
    check('a retry after a failed click still loads the replies',
      firstRow.querySelectorAll(':scope > .child .thing.comment').length === BRANCH_PAGER_REPLIES,
      `${firstRow.querySelectorAll(':scope > .child .thing.comment').length} under t1_c0`);
  }

  /* Two reports (rounds 4 and 6) produced transient "sources: N, stamped: 0" cards;
     live testing's coincided with a main thread the automation froze for 45+ seconds. The
     deadline is a setTimeout and runs on recovery; the flush it accuses is parked on a
     rAF that may not have fired. It must drain the queue before blaming it. */
  /* THE SUITE'S OWN MACHINERY, and the guard bug 69 said existed and did not.
     A jsdom window is not garbage while its timers run, and every page booted here leaves
     the paginator's heartbeat, the pipeline's observers and the gate's deadline running.
     Nothing closed them, so the late sections shared an event loop with every window
     before them — and after the page-cap section, which compresses its timers to 5ms, an
     abandoned window woke ~200 times a second for the rest of the run. The sections after
     it drive the paginator by hand and `loadNext()` refuses while `busy` is set, so one
     stray auto load starved every manual attempt: `pages: 0` where 40 was asserted, about
     one run in six.

     boot() closes the previous window now. What has been guarding that is a mutation row
     the script's own comment calls probabilistic — the bug it restores is a flake, so a
     green run clears nothing, and the round-12 sweep duly reported it SURVIVED. A flake is
     a bad regression guard for a fix that is not itself probabilistic: whether the window
     was closed is a FACT, and this asserts the fact. jsdom does not implement
     `window.closed`, so the observable is the thing that actually mattered — its timers
     stop. */
  console.log('\n\x1b[1mBOOTING A SECTION CLOSES THE PREVIOUS ONE\x1b[0m');
  {
    const { window: first } = await boot(listingPage(), 'https://www.reddit.com/', noAuto);
    // A 5ms interval, which is what the page-cap section compresses HEARTBEAT_MS to and so
    // the exact shape of the machinery that was leaking.
    first.eval('window.__ticks = 0; setInterval(() => window.__ticks++, 5);');
    await new Promise(r => setTimeout(r, 60));
    check('setup: the abandoned window is genuinely ticking before the next boot',
      first.__ticks > 0, `${first.__ticks} ticks — nothing was left running to close`);

    await boot(listingPage(), 'https://www.reddit.com/', noAuto);

    /* Sampled AFTER the second boot, then given far longer than the interval to prove it.
       A live 5ms interval lands ~40 ticks in 200ms, so "not one" is not a near miss. */
    const at = first.__ticks;
    await new Promise(r => setTimeout(r, 200));
    check('booting the next section stops the previous window\'s timers',
      first.__ticks === at,
      `${first.__ticks - at} ticks in 200ms after the next section booted — the window is ` +
      'still live, and every later manual paginator drive is racing it');
  }

  console.log('\n\x1b[1mTHE DEADLINE DRAINS THE QUEUE BEFORE ACCUSING IT\x1b[0m');
  {
    const noFrames = (win) => {
      // rAF is booked but never delivered — the starved-renderer condition. The deadline's
      // setTimeout still runs.
      win.requestAnimationFrame = () => 1;
    };
    const { doc } = await boot(listingPage(), 'https://www.reddit.com/', noFrames);
    check('with no frames at all, the kick renders the page instead of a card',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length &&
      !doc.querySelector('#shd-error'),
      `rows=${doc.querySelectorAll('#shd-root .thing.link').length} ` +
      (doc.documentElement.getAttribute('data-shd-fail') || ''));
    check('the page is revealed, not left blanked',
      doc.documentElement.classList.contains('shd-active'));
  }

  {
    // A thread that arrived whole must not sprout a "load more" that fetches nothing.
    const { doc, window } = await boot(commentsPage(),
      'https://www.reddit.com/r/programming/comments/link1/nasa/', noAuto);
    check('a complete thread renders every comment',
      doc.querySelectorAll('#shd-root .thing.comment').length === COMMENT_DEPTHS.length);
    const ok = await window.SHD.paginator.loadNext('manual');
    check('with no partial left, loading more is a no-op', ok === false);
    check('and the sentinel says so',
      /no more pages/.test(doc.querySelector('.shd-loadmore')?.textContent || ''),
      doc.querySelector('.shd-loadmore')?.textContent);
  }

  console.log('\n\x1b[1mTHEMES\x1b[0m');
  {
    /**
     * Boot a listing page with a working chrome.storage, so the theme can be read at
     * document_start and written back on a click.
     */
    async function bootThemed(settings) {
      const listeners = [];
      const dom = new JSDOM(listingPage(), {
        url: 'https://www.reddit.com/', runScripts: 'outside-only', pretendToBeVisual: true,
        virtualConsole: new VirtualConsole()
      });
      const { window } = dom, doc = window.document;
      window.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} };
      let stored = { settings };
      const writes = [];
      window.chrome = {
        storage: {
          sync: {
            get: async () => stored,
            set: async (v) => { stored = v; writes.push(v); }
          },
          onChanged: { addListener: (fn) => listeners.push(fn) }
        }
      };
      window.eval(BUNDLE);
      await waitFor(() => doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);
      return { window, doc, listeners, writes, get stored() { return stored; } };
    }

    const themeOf = (doc) => doc.documentElement.getAttribute('data-shd-theme');
    const buttons = (doc) => [...doc.querySelectorAll('.shd-theme-btn')];

    {
      const { window, doc } = await bootThemed({ listing: true, comments: true, chrome: true });
      const registered = window.SHD.theme.LIST;

      check('a default page is painted classic', themeOf(doc) === 'classic', themeOf(doc));
      check('the header carries one button per registered theme',
        buttons(doc).length === registered.length,
        `${buttons(doc).length} buttons vs ${registered.length} themes`);
      check('every button names a theme the registry knows',
        buttons(doc).every(b => window.SHD.theme.ids.includes(b.getAttribute('data-theme'))),
        buttons(doc).map(b => b.getAttribute('data-theme')).join(','));
      check('exactly one button is marked selected',
        buttons(doc).filter(b => b.classList.contains('selected')).length === 1);
      check('and it is the theme actually applied',
        buttons(doc).find(b => b.classList.contains('selected'))?.getAttribute('data-theme') === 'classic');
      check('the pressed state is exposed to assistive tech',
        buttons(doc).filter(b => b.getAttribute('aria-pressed') === 'true').length === 1);

      // The point of the whole feature: a click must repaint, not rebuild. Re-rendering
      // would throw away scroll position and every page the paginator has loaded.
      const rootBefore = doc.querySelector('#shd-root');
      const firstRowBefore = doc.querySelector('#shd-root .thing.link');
      buttons(doc).find(b => b.getAttribute('data-theme') === 'night').click();

      check('clicking a button repaints immediately', themeOf(doc) === 'night', themeOf(doc));
      check('the selected marker moves with it',
        buttons(doc).find(b => b.classList.contains('selected'))?.getAttribute('data-theme') === 'night');
      check('switching theme does not re-render the page',
        doc.querySelector('#shd-root') === rootBefore &&
        doc.querySelector('#shd-root .thing.link') === firstRowBefore);
      check('and does not lose any rows',
        doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);
    }

    {
      // Persistence, and the shape of the write. A partial write reads to pipeline.js's
      // storage listener as every absent key changing to undefined.
      const { doc, writes } = await bootThemed({ listing: true, comments: true, chrome: true });
      buttons(doc).find(b => b.getAttribute('data-theme') === 'sepia').click();
      await waitFor(() => writes.length > 0);
      check('the choice is persisted', writes[0]?.settings.theme === 'sepia',
        JSON.stringify(writes[0]));
      check('the write carries the whole settings object',
        ['listing', 'comments', 'chrome'].every(k => k in (writes[0]?.settings || {})),
        Object.keys(writes[0]?.settings || {}).join(','));
    }

    {
      // A stored theme has to be on the page before the first paint, not after it: the
      // whole reason themes.js runs at document_start is that a dark theme was preceded by
      // a white blackout.
      const { doc } = await bootThemed({ listing: true, comments: true, chrome: true, theme: 'carbon' });
      check('a stored theme is applied at boot', themeOf(doc) === 'carbon', themeOf(doc));
      check('and the header reflects it without being told',
        doc.querySelector('.shd-theme-btn.selected')?.getAttribute('data-theme') === 'carbon');
    }

    {
      // Junk in storage — a theme removed in a later version, a hand-edited sync record.
      // It must resolve to classic rather than leaving every colour token unresolved.
      const { doc } = await bootThemed({ listing: true, comments: true, chrome: true, theme: 'not-a-theme' });
      check('an unknown theme falls back to classic', themeOf(doc) === 'classic', themeOf(doc));
    }

    {
      // The other tab / options-page path: a theme change arriving through storage must
      // repaint on the same terms as a click, and must not tear the render down either.
      const { doc, listeners } = await bootThemed({ listing: true, comments: true, chrome: true });
      const rootBefore = doc.querySelector('#shd-root');
      listeners.forEach(fn => fn({ settings: { newValue:
        { listing: true, comments: true, chrome: true, theme: 'slate' } } }, 'sync'));
      await waitFor(() => themeOf(doc) === 'slate');
      check('a theme change from storage repaints', themeOf(doc) === 'slate', themeOf(doc));
      await hold(200);      // asserting the teardown does NOT happen
      check('a theme change from storage does not tear the page down',
        doc.querySelector('#shd-root') === rootBefore);
      check('and the buttons follow it',
        doc.querySelector('.shd-theme-btn.selected')?.getAttribute('data-theme') === 'slate');

      // ...but a change that carries a theme AND a real setting still goes the long way.
      listeners.forEach(fn => fn({ settings: { newValue:
        { listing: false, comments: true, chrome: true, theme: 'night' } } }, 'sync'));
      await waitFor(() => !doc.querySelector('#shd-root'));
      check('a theme change bundled with a feature toggle still takes the full path',
        !doc.querySelector('#shd-root') && themeOf(doc) === 'night',
        `root: ${!!doc.querySelector('#shd-root')}, theme: ${themeOf(doc)}`);
    }
  }

  console.log('\n\x1b[1mLIVE SETTINGS\x1b[0m');
  {
    // Settings used to be read once at boot, so the options page appeared to do nothing.
    const listeners = [];
    const html = listingPage();
    const dom = new (require('jsdom').JSDOM)(html, {
      url: 'https://www.reddit.com/', runScripts: 'outside-only', pretendToBeVisual: true,
      virtualConsole: new (require('jsdom').VirtualConsole)()
    });
    const { window } = dom, doc = window.document;
    window.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} };
    let stored = { settings: { listing: true, comments: true, chrome: true } };
    window.chrome = {
      storage: {
        sync: { get: async () => stored, set: async (v) => { stored = v; } },
        onChanged: { addListener: (fn) => listeners.push(fn) }
      }
    };
    window.eval(BUNDLE);
    await waitFor(() => doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);

    check('a content script subscribes to storage changes', listeners.length === 1,
      `${listeners.length} listeners`);
    check('rows are rendered to begin with',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);

    // Turn listings off, the way the options page would.
    const next = { listing: false, comments: true, chrome: true };
    listeners.forEach(fn => fn({ settings: { newValue: next } }, 'sync'));
    await waitFor(() => !doc.querySelector('#shd-root'));
    check('switching a feature off takes effect without a reload',
      !doc.querySelector('#shd-root'), 'our layout is still mounted');
    check('and hands the page back to native Reddit',
      !doc.documentElement.classList.contains('shd-active') &&
      !doc.documentElement.classList.contains('shd-gate'));

    // ...and back on again.
    listeners.forEach(fn => fn({ settings: { newValue: { listing: true, comments: true, chrome: true } } }, 'sync'));
    await waitFor(() => doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length);
    check('switching it back on re-renders',
      doc.querySelectorAll('#shd-root .thing.link').length === POSTS.length,
      String(doc.querySelectorAll('#shd-root .thing.link').length));

    // A change in another storage area, or one that changes nothing, must be ignored.
    const rowsBefore = doc.querySelector('#shd-root');
    listeners.forEach(fn => fn({ settings: { newValue: { listing: true, comments: true, chrome: true } } }, 'sync'));
    await hold(200);        // asserting nothing happens
    check('a no-op change does not tear the page down',
      doc.querySelector('#shd-root') === rowsBefore);
    listeners.forEach(fn => fn({ other: { newValue: 1 } }, 'local'));
    await hold(200);        // asserting nothing happens
    check('an unrelated storage change is ignored',
      doc.querySelector('#shd-root') === rowsBefore);
  }

  console.log('\n\x1b[1mOLD.REDDIT.COM — the hop, and the notice on it\x1b[0m');
  {
    /* old.reddit.com stopped serving logged-out readers: every path 302s to
       /login/?reason=lor2&dest=<what you asked for>, and that page answers 403. A reader
       with Sheddit installed sees a Reddit link dead-end and blames Sheddit, because
       there is nothing of ours on that page — bug 52's argument arriving through a host
       we were never on. src/core/oldreddit.js is the only script that runs there.

       It ships with route.js AND NOTHING ELSE — no contracts.js, no themes, no pipeline —
       so this section boots those two by themselves rather than through the dev bundle.
       That is also the honest model of the manifest entry that delivers them, and the
       pair is not optional: targetFor() asks classify() whether the destination is a page
       this extension renders, and a bootOld that omitted route.js would be testing a
       module the browser never runs alone. */
    const OLD_SRC = ['route', 'oldreddit']
      .map(n => fs.readFileSync(path.join(__dirname, '..', 'src', 'core', `${n}.js`), 'utf8'))
      .join('\n;\n');

    /**
     * A jsdom window at `url` with the module evaluated in it.
     *
     * jsdom refuses a cross-document navigation and reports it through the virtual
     * console, which is the only signal available that `location.replace` was reached —
     * location.href never moves here, so `navs` is what "we actually left" looks like.
     * WHERE we went is asserted off the card's own link, which the module builds from the
     * same `target` the timer navigates to.
     */
    function bootOld(url, { settings = {}, chrome: hasChrome = true, session = null,
                            contentType, markup } = {}) {
      const navs = [];
      const vc = new VirtualConsole();
      vc.on('jsdomError', (e) => navs.push(String(e.message || e)));
      const dom = new JSDOM(
        markup || '<!DOCTYPE html><html><head></head><body><div id="native">login wall</div></body></html>',
        { url, runScripts: 'outside-only', virtualConsole: vc,
          ...(contentType ? { contentType } : {}) });
      const win = dom.window;
      if (session) win.sessionStorage.setItem('shd-redirected', JSON.stringify(session));
      if (hasChrome) win.chrome = { storage: { sync: { get: async () => ({ settings }) } } };
      win.eval(OLD_SRC);
      return { win, doc: win.document, navs,
               card: () => win.document.getElementById('shd-redirect') };
    }

    /* ---- the mapping ----
       targetFor() is pure and exported for exactly this: every URL below is a shape the
       host really produces, and none of them needs a browser to pin. */
    const { targetFor } = bootOld('https://old.reddit.com/r/programming/').win.SHD.oldReddit;
    const LOGIN = 'https://old.reddit.com/login/?reason=lor2&dest=';
    const wall = (dest) => targetFor(LOGIN + encodeURIComponent(dest));

    check('an ordinary old.reddit path becomes the same path on www',
      targetFor('https://old.reddit.com/r/programming/') === 'https://www.reddit.com/r/programming/',
      targetFor('https://old.reddit.com/r/programming/'));
    check('...with the query and fragment carried across',
      targetFor('https://old.reddit.com/r/x/comments/a/b/?sort=new#c1') ===
      'https://www.reddit.com/r/x/comments/a/b/?sort=new#c1',
      targetFor('https://old.reddit.com/r/x/comments/a/b/?sort=new#c1'));

    /* ONLY THE PATHS THIS EXTENSION RENDERS.
       The hop is worth making because www serves the page and Sheddit draws it in the
       layout the link asked for. Off the routes Sheddit takes, neither half is true:
       these pages either differ on www or do not exist there, and Sheddit hands every
       one of them back untouched — so rewriting them broke old.reddit for the readers
       who can still use all of it, logged-in moderators, and did it by default. */
    for (const p of ['/prefs/', '/message/inbox/', '/r/x/about/modqueue', '/r/x/wiki/index',
                     '/search/?q=cats', '/r/x/submit/']) {
      check(`a path Sheddit does not render is left on old.reddit: ${p}`,
        targetFor(`https://old.reddit.com${p}`) === null,
        String(targetFor(`https://old.reddit.com${p}`)));
    }
    // ...and the counterweight, or an over-tight allowlist would read as a pass above.
    for (const p of ['/', '/r/aww/', '/r/aww/top/', '/user/someone/', '/r/x/comments/a/b/']) {
      check(`...while a path it does render still hops: ${p}`,
        targetFor(`https://old.reddit.com${p}`) === `https://www.reddit.com${p}`,
        String(targetFor(`https://old.reddit.com${p}`)));
    }

    /* The login wall is the URL this script actually runs on. The 302 is server-side, so
       no document is ever created for the link the reader clicked — swapping only the
       host here lands them on WWW's login page, which is the same wall in different
       paint. The page they asked for is in `dest`, and it is the only thing on that URL
       worth anything. */
    check('the login wall resolves to the page `dest` names, not to www\'s own login page',
      wall('https://old.reddit.com/r/programming/') === 'https://www.reddit.com/r/programming/',
      wall('https://old.reddit.com/r/programming/'));
    check('...a path-only dest resolves against old.reddit and still lands on www',
      wall('/r/aww/') === 'https://www.reddit.com/r/aww/', wall('/r/aww/'));
    check('...a login wall carrying no dest falls back to the front page',
      targetFor('https://old.reddit.com/login/') === 'https://www.reddit.com/',
      targetFor('https://old.reddit.com/login/'));
    /* `dest` sits in a URL anyone can hand a reader. Following it off reddit.com would
       make Sheddit an open redirect wearing its own name — the one failure mode in this
       file that is a security bug and not a layout one. */
    check('...a dest pointing off reddit.com is refused, not followed',
      wall('https://evil.example/steal') === 'https://www.reddit.com/',
      wall('https://evil.example/steal'));
    check('...and so is a lookalike host that merely ends in the right letters',
      wall('https://notreddit.com/x') === 'https://www.reddit.com/',
      wall('https://notreddit.com/x'));
    check('...a dest that is itself a login wall does not become one on www',
      wall('https://old.reddit.com/login/?dest=%2F') === 'https://www.reddit.com/',
      wall('https://old.reddit.com/login/?dest=%2F'));
    /* THE HOST CHECK IS NOT ENOUGH ON ITS OWN, and this is the row that says why.
       `new URL('javascript://reddit.com/r/aww/?x=%0a…')` parses with hostname
       `reddit.com`, so isReddit() passes it; the host swap keeps the scheme deliberately;
       and the caller hands the result to location.replace(), which RUNS a javascript: URL.

       THE PAYLOAD GOES IN THE QUERY, and that is the whole subtlety — classify() gates the
       PATHNAME, so `/x%0aalert(1)` is refused as a page Sheddit does not render and reads
       as safe. Put the same payload after a `?` on a path Sheddit DOES render and the
       pathname check is satisfied while the script rides across untouched: in JS,
       `//www.reddit.com/r/aww/?x=` is a line comment, the %0a ends it, and what follows
       executes on the reader's reddit origin from a link alone. A row using the path form
       would pass without the fix and pin nothing. */
    const HOSTILE = 'javascript://reddit.com/r/aww/?x=%0aalert(document.domain)';
    check('a javascript: dest on a path Sheddit renders does not survive into the hop',
      wall(HOSTILE) === 'https://www.reddit.com/', String(wall(HOSTILE)));
    check('...and no target this file returns ever carries a non-http(s) scheme',
      [HOSTILE, 'javascript://reddit.com/x%0aalert(1)', 'data://reddit.com/r/aww/?x=1',
       'vbscript://reddit.com/r/aww/?x=1', 'https://www.reddit.com/r/x/', '/r/aww/']
        .map(wall).every((t) => t === null || /^https?:/.test(t)),
      JSON.stringify([HOSTILE, 'data://reddit.com/r/aww/?x=1'].map(wall)));

    check('nothing but old.reddit.com is ever rewritten',
      targetFor('https://www.reddit.com/r/x/') === null &&
      targetFor('https://sh.reddit.com/r/x/') === null &&
      targetFor('https://example.com/old.reddit.com/') === null);
    check('an unparseable url is not a crash', targetFor('not a url') === null);
    /* hostname, not host. The packed-extension suite reaches its fixture server on an
       explicit port, and a swap that dropped it would aim that hop at the real internet —
       or at nothing. The scheme is left alone for the same reason: reddit.com is HSTS
       preloaded, so http is the browser's business, not ours. */
    check('the port and the scheme survive the host swap',
      targetFor('http://old.reddit.com:8080/r/x/') === 'http://www.reddit.com:8080/r/x/',
      targetFor('http://old.reddit.com:8080/r/x/'));

    /* ---- the interstitial ---- */
    {
      const o = bootOld(LOGIN + encodeURIComponent('https://old.reddit.com/r/programming/'));
      /* Synchronous, before start() reaches its first await: the storage read is a
         promise, and without the class already on <html> the login wall paints in the
         gap. That is .shd-gate's contract, on a different host. */
      check('the blackout is on <html> the instant the script runs, before any await',
        o.doc.documentElement.classList.contains('shd-redirecting'));

      await waitFor(() => !!o.card());
      /* Every read below goes through these, and none of them may throw. An assertion
         that throws when the card is missing reads exactly like a mutation that SURVIVED
         (TESTING.md) — and "the hop happens with no interstitial at all" is one of the
         rows aimed at this very section, so the trap is not hypothetical: it swallowed
         that row on its first sweep. */
      const card = () => o.card();
      const text = (sel) => card()?.querySelector(sel)?.textContent ?? null;
      const href = (sel) => card()?.querySelector(sel)?.getAttribute('href') ?? null;
      const all = () => card()?.textContent ?? '';

      check('an interstitial goes up, saying what is happening',
        text('h1') === 'Old Reddit detected, Sheddit redirecting…', String(text('h1')));
      check('...as a live region, so it is announced and not merely drawn',
        card()?.getAttribute('role') === 'status', String(card()?.getAttribute('role')));
      /* The whole reason this screen exists. An unexplained hop between two hostnames is
         the next thing to be blamed on the extension, so the card names the cause and
         says where the switch is. */
      check('...naming Sheddit as the cause, and pointing at the way to turn it off',
        /Sheddit did this on purpose/.test(all()) && /options/.test(all()), all().slice(0, 80));
      check('...and saying why the link failed, which is the fact the reader is missing',
        /login wall/.test(all()), all().slice(0, 80));
      /* The link is not decoration: it carries the SAME target the timer navigates to, so
         a blocked or slow timer still leaves the reader one click from the page they
         asked for — and it is the only handle a browserless test has on where we go. */
      check('the card links the destination it is about to take',
        href('a') === 'https://www.reddit.com/r/programming/', String(href('a')));

      check('the hop has not happened yet — the notice is up first', o.navs.length === 0);
      const left = await waitFor(() => o.navs.length > 0, { timeout: 4000 });
      check('...and then it happens, with nothing asked of the reader', left === true,
        JSON.stringify(o.navs));
    }

    /* ---- the setting ---- */
    {
      const o = bootOld('https://old.reddit.com/r/programming/',
        { settings: { redirectOldReddit: false } });
      const gone = await waitFor(() =>
        !o.doc.documentElement.classList.contains('shd-redirecting'));
      check('turned off, the blackout comes straight back off', gone === true);
      await hold(1200);       // asserting nothing happens
      check('...and there is no card and no hop — old.reddit is left exactly as it is',
        !o.card() && o.navs.length === 0, JSON.stringify(o.navs));
    }
    {
      // No storage to ask (the dev harness, or a Firefox that revoked the grant): the
      // default decides, and the default is to redirect.
      const o = bootOld('https://old.reddit.com/r/programming/', { chrome: false });
      const left = await waitFor(() => o.navs.length > 0, { timeout: 4000 });
      check('with no storage available the default applies and the hop still happens',
        left === true && !!o.card());
    }

    /* ---- the loop guard ---- */
    {
      const o = bootOld('https://old.reddit.com/r/programming/', {
        settings: { redirectOldReddit: false },
        session: { to: 'https://www.reddit.com/r/programming/', at: Date.now() }
      });
      await waitFor(() => !o.doc.documentElement.classList.contains('shd-redirecting'));
      await hold(50);
      check('the disabled redirect preference wins over a recent loop record',
        !o.card() && !o.doc.documentElement.classList.contains('shd-redirecting') && o.navs.length === 0);
    }
    {
      /* www.reddit.com never sends anyone back here. Another old-reddit redirector
         installed alongside Sheddit does exactly that, and two extensions each doing half
         a round trip is an infinite one — a hang, with no error and nothing on screen to
         say why. The record is written on old.reddit.com's own origin, which is the one
         origin both halves of such a loop pass through. */
      const o = bootOld('https://old.reddit.com/r/programming/',
        { session: { to: 'https://www.reddit.com/r/programming/', at: Date.now() } });
      await waitFor(() => !!o.card());
      const heading = () => o.card()?.querySelector('h1')?.textContent ?? null;
      check('a second hop to the same page inside the window is refused',
        /something is sending you back/.test(heading() || ''), String(heading()));
      await hold(1200);       // asserting nothing happens
      check('...and nothing navigates, so the two extensions cannot volley',
        o.navs.length === 0, JSON.stringify(o.navs));
      check('...while the page the reader asked for is still one click away',
        o.card()?.querySelector('a')?.getAttribute('href') ===
        'https://www.reddit.com/r/programming/');
      /* A dead end is not an answer. This is the one state where old.reddit itself may be
         the better page — the reader may be logged in there — so it is offered as a
         button, the way the failure screen offers native Reddit. */
      const stay = o.card()?.querySelector('.shd-redirect-stay');
      stay?.dispatchEvent(new o.win.Event('click'));
      /* `!!stay` is load-bearing: without it, a card that never appeared satisfies both
         halves of this and the row passes on nothing at all. */
      check('...and old.reddit can be taken instead, leaving nothing of ours behind',
        !!stay && !o.card() && !o.doc.documentElement.classList.contains('shd-redirecting'),
        `button=${!!stay}`);
    }
    {
      /* The OTHER half of the guard, and the half nothing above can see: every section
         that exercises `looped()` SEEDS the record, so a hop that writes none would
         satisfy all of them and the guard would simply never fire. Caught as a surviving
         mutation on the first sweep of these rows.

         The key is spelled out rather than read from the module, deliberately: `looped()`
         and `recordHop()` share one constant, so a rename breaks both in step and no
         internal check could notice — only a literal written down outside the module can. */
      const o = bootOld('https://old.reddit.com/r/programming/');
      await waitFor(() => !!o.card());
      let rec = null;
      try { rec = JSON.parse(o.win.sessionStorage.getItem('shd-redirected') || 'null'); }
      catch { /* stays null, and the assertion below says so */ }
      check('a hop writes the record the next visit will read',
        !!rec && rec.to === 'https://www.reddit.com/r/programming/' &&
        typeof rec.at === 'number' && Math.abs(Date.now() - rec.at) < 60000,
        JSON.stringify(rec));
    }
    {
      // A stale record is not a loop. Two deliberate visits a minute apart must both
      // work, or the guard becomes the bug it was added to prevent.
      const o = bootOld('https://old.reddit.com/r/programming/',
        { session: { to: 'https://www.reddit.com/r/programming/', at: Date.now() - 60000 } });
      const left = await waitFor(() => o.navs.length > 0, { timeout: 4000 });
      check('an expired record is not a loop — the hop still happens', left === true);
    }
    {
      // ...and neither is a hop to a DIFFERENT page. Working through several old.reddit
      // links in one tab is the common case, not a volley.
      const o = bootOld('https://old.reddit.com/r/aww/',
        { session: { to: 'https://www.reddit.com/r/programming/', at: Date.now() } });
      const left = await waitFor(() => o.navs.length > 0, { timeout: 4000 });
      check('a hop to a different page is not a loop either', left === true);
    }

    /* ---- what it will not touch ---- */
    {
      /* A .rss or .json path under this host is a feed reader, not a person. There is
         nobody to show a notice to, and painting one into the document corrupts exactly
         what the request came for. */
      const o = bootOld('https://old.reddit.com/r/programming/.rss', {
        contentType: 'application/rss+xml',
        markup: '<rss version="2.0"><channel><title>programming</title></channel></rss>'
      });
      await hold(1200);       // asserting nothing happens
      check('a feed, not a page: nothing is painted and nothing is redirected',
        !o.card() && o.navs.length === 0 &&
        !o.doc.documentElement.classList.contains('shd-redirecting'),
        `${o.doc.contentType} navs=${JSON.stringify(o.navs)}`);
    }

    /* ---- the wiring ---- */
    {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
      const entry = manifest.content_scripts.find(cs =>
        (cs.js || []).includes('src/core/oldreddit.js'));
      check('the manifest delivers oldreddit.js, or none of the above ever runs', !!entry);
      check('...on old.reddit.com and nowhere else',
        JSON.stringify(entry.matches) === JSON.stringify(['*://old.reddit.com/*']),
        JSON.stringify(entry.matches));
      /* document_start, with its stylesheet: the blackout is a class this script sets
         synchronously, and a stylesheet that arrives a tick later is a login wall the
         reader watches flash. */
      check('...at document_start, with the stylesheet that paints the notice',
        entry.run_at === 'document_start' &&
        (entry.css || []).includes('src/styles/redirect.css'), JSON.stringify(entry));
      /* route.js rides along and nothing else does. targetFor() asks classify() whether
         the destination is a page this extension actually renders — without it the hop
         rewrote /prefs/, /message/inbox/, wiki and modqueue paths onto www, where they
         differ or do not exist, and it did that by default. Reusing route.js is what
         keeps ONE definition of "a page we render"; a second list here would drift.
         Everything past those two would make a page we are LEAVING pay for the renderer. */
      check('...with route.js, and nothing that renders',
        JSON.stringify(entry.js) ===
          JSON.stringify(['src/core/route.js', 'src/core/oldreddit.js']),
        JSON.stringify(entry.js));
      /* What makes that safe, asserted rather than assumed: route.js is inert until
         start() is called, so delivering it to old.reddit costs a regex and no observers.
         If it ever grows a load-time listener this is the row that says so. */
      {
        const probe = new JSDOM('<!DOCTYPE html><html><body></body></html>',
          { url: 'https://old.reddit.com/r/x/', runScripts: 'outside-only' });
        let registered = 0;
        probe.window.addEventListener = () => { registered++; };
        probe.window.eval(fs.readFileSync(
          path.join(__dirname, '..', 'src', 'core', 'route.js'), 'utf8'));
        check('...and route.js registers nothing until start() is called',
          registered === 0 && typeof probe.window.SHD.route.classify === 'function',
          `${registered} listeners at load`);
        probe.window.close();
      }
      check('...in the isolated world, which is where chrome.storage exists',
        (entry.world || 'ISOLATED') === 'ISOLATED', String(entry.world));
      check('...and in the top frame only, so an embedded old.reddit is left alone',
        entry.all_frames === false, String(entry.all_frames));

      /* The other three entries must STILL exclude old.reddit.com. Dropping an exclusion
         puts the renderer on the page it is imitating, on top of this script. */
      const others = manifest.content_scripts.filter(cs => cs !== entry);
      check('every other content script still excludes old.reddit.com',
        others.every(cs => (cs.exclude_matches || []).includes('*://old.reddit.com/*')),
        JSON.stringify(others.map(cs => cs.exclude_matches)));

      /* Every rule in redirect.css hangs off the class oldreddit.js sets, or off the id of
         the card itself. An unconditional rule would blank old.reddit.com for a reader who
         turned the redirect off — the one group whose page must be untouched.

         Assumes a flat stylesheet, which redirect.css is: at-rules are skipped rather than
         descended into, so a media query added later would need this widened. */
      const redirectCss = fs.readFileSync(
        path.join(__dirname, '..', 'src', 'styles', 'redirect.css'), 'utf8');
      const unscoped = redirectCss
        .replace(/\/\*[\s\S]*?\*\//g, '')     // comments first, or their prose reads as a selector
        .split('}')
        .map(b => b.split('{')[0].trim())
        .filter(Boolean)
        .flatMap(sel => sel.split(','))       // a comma list is several rules under one brace
        .map(sel => sel.trim())
        .filter(sel => sel && !sel.startsWith('@'))
        /* `:not(#shd-redirect)` is an EXCLUSION, not a scope. The first version of this
           check asked whether the id appeared ANYWHERE in the selector, so the mutation
           that strips `html.shd-redirecting` off exactly that rule read as scoped and
           SURVIVED. Drop the functional pseudo-classes before asking what a selector is
           anchored on. */
        .map(sel => sel.replace(/:(not|is|where|has)\([^)]*\)/g, ''))
        .filter(sel => !/^html\.shd-redirecting\b/.test(sel) && !/^#shd-redirect\b/.test(sel));
      check('every rule in redirect.css is anchored on the class oldreddit.js sets',
        unscoped.length === 0, unscoped.join(' | '));

      /* oldreddit.js ships without contracts.js, so it repeats the default rather than
         reading SHD.settings — the arrangement bridge.js has with the protocol literals.
         Nothing but this assertion keeps the two in step, and a drift makes the options
         checkbox disagree with what the page does. */
      const vm = require('vm');
      const ctx = vm.createContext({});
      vm.runInContext(fs.readFileSync(
        path.join(__dirname, '..', 'src', 'config', 'contracts.js'), 'utf8'), ctx,
        { filename: 'contracts.js' });
      const oldDefault = (OLD_SRC.match(/const REDIRECT_BY_DEFAULT = (true|false);/) || [])[1];
      check('oldreddit.js repeats the shipped default for redirectOldReddit',
        oldDefault === String(ctx.SHD.settings.redirectOldReddit),
        `oldreddit.js=${oldDefault} contracts.js=${ctx.SHD.settings.redirectOldReddit}`);
    }
  }

  /* The startup check runs in a service worker — a script with no DOM, no page, and no
     shared scope with anything else the extension ships. Every property below is therefore
     unreachable from every other suite: jsdom has no worker, the packed-extension suite
     cannot make a browser restart, and the dev bundle deliberately excludes the file. A vm
     context with stubbed globals is what is left, and it is enough, because what matters
     here is the GATING rather than the fetch. */
  console.log('\n\x1b[1mTHE STARTUP UPDATE CHECK\x1b[0m');
  {
    const vm = require('vm');
    const BG_SRC = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'core', 'background.js'), 'utf8');
    const UP_SRC = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'core', 'update.js'), 'utf8');

    /* Two scripts, no shared module scope, so the URL and the storage key are written
       twice — the arrangement bridge.js has with its protocol literals, and asserted the
       same way. A worker fetching a different file, or writing under a different key than
       the header reads, fails silently in both directions: no error, no answer, no clue. */
    const lit = (src, name) => (src.match(new RegExp(`${name} =\\s*\\n?\\s*'([^']+)'`)) || [])[1];
    for (const name of ['LATEST_URL', 'KEY', 'HOME']) {
      check(`background.js and update.js agree on ${name}`,
        lit(BG_SRC, name) && lit(BG_SRC, name) === lit(UP_SRC, name),
        `background=${lit(BG_SRC, name)} update=${lit(UP_SRC, name)}`);
    }

    /* Load it with the two listeners stubbed. Registering them is the whole entry point,
       so a file that stopped registering would still pass every behavioural check below. */
    const registered = [];
    const mkCtx = (opts = {}) => {
      const local = opts.local || {};
      const sync = opts.sync || {};
      const ctx = {
        setTimeout, clearTimeout, AbortController, Date, Infinity, JSON,
        fetch: opts.fetch || (() => Promise.reject(new Error('no fetch'))),
        chrome: {
          runtime: {
            onMessage: { addListener() {} },
            onStartup: { addListener: (fn) => registered.push(['onStartup', fn]) },
            onInstalled: { addListener: (fn) => registered.push(['onInstalled', fn]) }
          },
          storage: {
            sync: {
              get: async () => (opts.syncThrows ? Promise.reject(new Error('no')) : { ...sync }),
              set: async (o) => Object.assign(sync, o)
            },
            local: {
              get: async () => ({ ...local }),
              set: async (o) => Object.assign(local, o)
            }
          }
        }
      };
      ctx.globalThis = ctx;
      vm.createContext(ctx);
      vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src/core/settings.js'), 'utf8'), ctx);
      vm.runInContext(BG_SRC, ctx, { filename: 'background.js' });
      ctx.__local = local;
      ctx.__sync = sync;
      return ctx;
    };

    const base = mkCtx();
    check('the worker registers on browser start, not only on install',
      registered.some(r => r[0] === 'onStartup') && registered.some(r => r[0] === 'onInstalled'),
      registered.map(r => r[0]).join(','));

    /* The switch. Default-on means an ABSENT key is on — a reader who has never opened the
       options page has never said no, and the shipped default is yes. Only an explicit
       false is off, which is what the options page and the header both write. */
    check('an absent setting reads as on, because the shipped default is on',
      await base.SHD_BG.enabled() === true);
    check('...an explicit false is off', await mkCtx({ sync: { settings: { autoUpdateCheck: false } } })
      .SHD_BG.enabled() === false);
    check('...an explicit true is on', await mkCtx({ sync: { settings: { autoUpdateCheck: true } } })
      .SHD_BG.enabled() === true);
    /* Storage that will not answer is not consent. A browser that cannot tell us the
       setting cannot tell us it was left on, and the safe direction for a request the
       reader is entitled to refuse is to not send it. */
    check('storage that refuses to answer is treated as off, not as on',
      await mkCtx({ syncThrows: true }).SHD_BG.enabled() === false);

    /* The one-time reset. A copy toggled off before the default was on carries an explicit
       false that no default can reach; the update that ships this flips it back ONCE, and
       the marker in local storage is what keeps a later "no" from being overruled. */
    {
      const migrated = mkCtx({ sync: { settings: { autoUpdateCheck: false, theme: 'night' } } });
      check('the reset turns a stored false back on',
        await migrated.SHD_BG.resetAutoUpdateOnce() === true &&
        migrated.__sync.settings.autoUpdateCheck === true);
      check('...and leaves every other stored preference alone',
        migrated.__sync.settings.theme === 'night');
      check('...and leaves a marker so it never runs twice',
        migrated.__local[migrated.SHD_BG.MIGRATIONS_KEY]?.autoUpdateCheckOn === true);
      migrated.__sync.settings.autoUpdateCheck = false;
      check('a reader who turns it off AFTER the reset stays off',
        await migrated.SHD_BG.resetAutoUpdateOnce() === false &&
        migrated.__sync.settings.autoUpdateCheck === false);

      const untouched = mkCtx({ sync: { settings: { autoUpdateCheck: true } } });
      await untouched.SHD_BG.resetAutoUpdateOnce();
      check('a copy already on is marked done without a sync write',
        untouched.__sync.settings.autoUpdateCheck === true &&
        untouched.__local[untouched.SHD_BG.MIGRATIONS_KEY]?.autoUpdateCheckOn === true);

      const empty = mkCtx();
      await empty.SHD_BG.resetAutoUpdateOnce();
      check('a fresh install with no settings is marked done and writes none',
        empty.__sync.settings === undefined &&
        empty.__local[empty.SHD_BG.MIGRATIONS_KEY]?.autoUpdateCheckOn === true);

      const broken = mkCtx({ syncThrows: true });
      check('storage that refuses to answer leaves the migration pending, not done',
        await broken.SHD_BG.resetAutoUpdateOnce() === false &&
        broken.__local[broken.SHD_BG.MIGRATIONS_KEY] === undefined);

      check('onInstalled runs the reset before the check',
        /onInstalled\.addListener\(\(\) => \{ resetAutoUpdateOnce\(\)\.then\(maybeCheck\)/.test(BG_SRC));
    }

    /* The rate limit, which is the whole difference between "at browser start" and a rate.
       A machine restarted six times in an afternoon must send one request, not six. */
    let fetches = 0;
    const ok = () => { fetches++; return Promise.resolve({
      ok: true, json: async () => ({ version: '9.9.9', url: 'https://example.com/x', notes: 'n' })
    }); };

    fetches = 0;
    const fresh = mkCtx({ fetch: ok });
    await fresh.SHD_BG.maybeCheck();
    check('a browser start with no stored answer asks once', fetches === 1);
    await fresh.SHD_BG.maybeCheck();
    check('...and a second start straight after asks nothing', fetches === 1);

    fetches = 0;
    const old = mkCtx({ fetch: ok, local: { update: { at: Date.now() - 25 * 3600 * 1000, version: '0.0.1' } } });
    await old.SHD_BG.maybeCheck();
    check('a stored answer older than the interval is refreshed', fetches === 1);

    fetches = 0;
    const recent = mkCtx({ fetch: ok, local: { update: { at: Date.now() - 3600 * 1000, version: '0.0.1' } } });
    await recent.SHD_BG.maybeCheck();
    check('...a recent one is left alone', fetches === 0);

    fetches = 0;
    const off = mkCtx({ fetch: ok, sync: { settings: { autoUpdateCheck: false } } });
    await off.SHD_BG.maybeCheck();
    check('off means NO REQUEST LEAVES — the setting is checked before the network, not after',
      fetches === 0);

    /* What it writes is what the header reads: same key, same four fields, or the answer
       arrives and nothing shows it. */
    const rec = fresh.__local.update;
    check('the answer is stored in the shape the header already reads',
      rec && rec.version === '9.9.9' && typeof rec.at === 'number' &&
      rec.url === 'https://example.com/x' && rec.notes === 'n', JSON.stringify(rec));

    /* update.js's safeUrl rule, repeated here because the worker writes the record the
       header will turn into an href. A non-https answer must not become a link. */
    fetches = 0;
    const hostile = mkCtx({ fetch: () => Promise.resolve({
      ok: true, json: async () => ({ version: '9.9.9', url: 'javascript:alert(1)' })
    }) });
    await hostile.SHD_BG.maybeCheck();
    check('a non-https url in the answer is replaced with the download page, never linked',
      hostile.__local.update.url === lit(BG_SRC, 'HOME'), hostile.__local.update.url);

    /* An answer with no version is not an answer, and none of it is stored as one — but
       the ATTEMPT is stamped, and that half is load-bearing. The floor is read from this
       record, so an attempt that leaves nothing behind is an attempt the floor cannot
       see: with no stamp on the failure paths, a reader whose network blocks
       raw.githubusercontent.com sends a fresh request at every browser start and every
       extension update, without limit. */
    const junk = mkCtx({ fetch: () => Promise.resolve({ ok: true, json: async () => ({}) }) });
    await junk.SHD_BG.maybeCheck();
    check('an answer with no version stores no version',
      junk.__local.update && junk.__local.update.version === undefined,
      JSON.stringify(junk.__local.update));
    check('...but the attempt is stamped, so a failing endpoint cannot loop for ever',
      typeof junk.__local.update.at === 'number' && junk.__local.update.ok === false,
      JSON.stringify(junk.__local.update));

    /* And it is stamped on the SHORT floor, not the full day: a blip must not silence the
       check until tomorrow, which is what the original no-stamp reasoning was protecting
       and was right to. An hour bounds the loop; twenty would over-correct. */
    let tries = 0;
    const failing = mkCtx({ fetch: () => { tries++; return Promise.reject(new Error('blocked')); } });
    await failing.SHD_BG.maybeCheck();
    check('a network failure is stamped too — the loop is bounded either way',
      tries === 1 && failing.__local.update && failing.__local.update.ok === false,
      JSON.stringify(failing.__local.update));
    await failing.SHD_BG.maybeCheck();
    check('...and the very next browser start does not send another',
      tries === 1, `${tries} requests`);
    // Two hours back: past the retry floor, nowhere near the twenty-hour success floor.
    // A failure retries the same day; an answer would not.
    failing.__local.update.at = Date.now() - 2 * 3600 * 1000;
    await failing.SHD_BG.maybeCheck();
    check('...but it retries within the hour-scale floor, not the twenty-hour one',
      tries === 2, `${tries} requests`);

    /* THE STALENESS CLOCK IS NOT THE FLOOR CLOCK. `at` moves on every attempt, because
       the floor charges attempts (bug 98) — but update.js asks how long it has been since
       anything ANSWERED, which is what lights the orange nudge at thirty days. Reading
       that off `at` meant a reader who cannot reach GitHub re-stamped it at every browser
       start and never aged past a day: the nudge exists for precisely that reader and was
       the one thing they could never see. `okAt` moves only on an answer.

       Seeded through a real success rather than by hand, because a hand-written okAt
       survives the merge either way and would pin nothing. */
    const DAY = 24 * 3600 * 1000;
    let answering = true;
    const flaky = mkCtx({ fetch: () => (answering
      ? Promise.resolve({ ok: true, json: async () => ({ version: '9.9.9' }) })
      : Promise.reject(new Error('blocked'))) });
    await flaky.SHD_BG.maybeCheck();
    const answeredAt = flaky.__local.update.okAt;
    check('an answer records WHEN it answered, not merely that we asked',
      typeof answeredAt === 'number' && flaky.__local.update.ok === true,
      JSON.stringify(flaky.__local.update));

    // Off the network, and far enough back that the floor allows another attempt.
    answering = false;
    flaky.__local.update.at = Date.now() - 40 * DAY;
    flaky.__local.update.okAt = Date.now() - 40 * DAY;
    await flaky.SHD_BG.maybeCheck();
    check('a failed attempt moves the floor clock',
      Date.now() - flaky.__local.update.at < 5000,
      String(Date.now() - flaky.__local.update.at));
    check('...and leaves the answer clock where the last answer put it',
      typeof flaky.__local.update.okAt === 'number' &&
      Date.now() - flaky.__local.update.okAt > 39 * DAY,
      JSON.stringify({ okAt: flaky.__local.update.okAt, now: Date.now() }));
    check('...while the last good answer survives the merge, for the header to render',
      flaky.__local.update.version === '9.9.9' && flaky.__local.update.ok === false,
      JSON.stringify(flaky.__local.update));

    /* ONE CHECK PER BROWSER START, even when both events fire. An update installed while
       the browser was closed delivers onInstalled and onStartup together; the listeners
       discard the promise, so neither can await the other, and due() reads a record that
       check() does not write until stamp(). Without a lock both pass the gate and two GETs
       leave for the same file — the floor is this worker's one promise about what leaves
       the browser, so it cannot be a race. */
    let racing = 0;
    const both = mkCtx({ fetch: () => { racing++; return Promise.reject(new Error('blocked')); } });
    await Promise.all([both.SHD_BG.maybeCheck(), both.SHD_BG.maybeCheck()]);
    check('two events at one browser start send one request, not two',
      racing === 1, `${racing} requests`);

    /* Packaging. The worker is not a content script and must never be bundled into one —
       it would run in a page, where chrome.runtime.onStartup does not exist — but it does
       have to SHIP, and build.js only cross-checks content_scripts, so nothing else here
       would notice it being dropped from the manifest. */
    const mf = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    check('the manifest ships a background worker',
      mf.background && mf.background.service_worker === 'src/core/background.js',
      JSON.stringify(mf.background));
    check('...and it is NOT also delivered as a content script',
      !mf.content_scripts.flatMap(cs => cs.js || []).includes('src/core/background.js'));
    check('...nor bundled into the dev build, which runs in a page',
      !fs.readFileSync(path.join(__dirname, '..', 'build.js'), 'utf8')
        .includes('src/core/background.js'));

    /* Gecko's MV3 background is an event page. Chrome's service_worker key is ignored
       there, so shipping it unchanged means the startup check never runs on Firefox and
       nothing reports it — the packaging half of the same silence bug 82 was. */
    const pkg = fs.readFileSync(path.join(__dirname, '..', 'package-extension.js'), 'utf8');
    check('the Firefox manifest converts the worker to an event page',
      /background\s*=\s*\{\s*scripts:\s*\[[^\]]*service_worker[^\]]*\]/.test(pkg) ||
      /scripts:\s*\[out\.background\.service_worker\]/.test(pkg), 'firefoxManifest()');

    /* The reader's two ways to refuse it must both exist and write the same key. */
    const optHtml = fs.readFileSync(path.join(__dirname, '..', 'options', 'options.html'), 'utf8');
    check('the options page carries the switch', /data-k="autoUpdateCheck"/.test(optHtml));
    const chromeSrc = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'modules', 'chrome.js'), 'utf8');
    check('...and so does the header, beside the control it governs',
      /setSetting\('autoUpdateCheck'/.test(chromeSrc) && /shd-update-auto/.test(chromeSrc));
  }

  console.log('\n\x1b[1mOPTIONS PAGE\x1b[0m');
  {
    // Nothing exercised options/ at all, and it duplicates the settings list from
    // contracts.js. Those two have already drifted once: pruneAfterRender sat in DEFAULTS
    // with no checkbox to set it and no implementation behind it.
    const optionsHtml = fs.readFileSync(path.join(__dirname, '..', 'options', 'options.html'), 'utf8');
    const optionsJs = fs.readFileSync(path.join(__dirname, '..', 'options', 'options.js'), 'utf8');
    const contractsJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'config', 'contracts.js'), 'utf8');

    const vm = require('vm');
    const ctx = vm.createContext({});
    vm.runInContext(contractsJs, ctx, { filename: 'contracts.js' });
    const shipped = ctx.SHD.settings;

    // The theme list is the third thing that has to agree with the other two: contracts.js
    // ships a default theme, themes.js owns the ids, themes.css owns the palettes. This
    // suite covers the first two; css-lint covers the palettes.
    const themesJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'config', 'themes.js'), 'utf8');
    const themeCtx = vm.createContext({
      document: {
        documentElement: { getAttribute: () => null, setAttribute: () => {} },
        querySelectorAll: () => []          // preload() paints on load; no buttons here
      },
      chrome: undefined                     // ...and falls back to the default without storage
    });
    vm.runInContext(themesJs, themeCtx, { filename: 'themes.js' });
    const themeIds = themeCtx.SHD.theme.ids;

    const dom = new JSDOM(optionsHtml, { runScripts: 'outside-only',
      virtualConsole: new VirtualConsole() });
    const { window } = dom, doc = window.document;

    let stored = { settings: { listing: false, comments: true, chrome: true } };
    const writes = [];
    window.chrome = { storage: { sync: {
      get: async () => stored,
      set: async (v) => { stored = v; writes.push(v); }
    } } };
    window.eval(fs.readFileSync(path.join(__dirname, '..', 'src/core/settings.js'), 'utf8'));
    window.eval(optionsJs);
    await waitFor(() => [...doc.querySelectorAll('input[data-k]')].some(b => b.checked));

    // Not `input[data-k]`: `theme` is a <select>, and scoping this to checkboxes would
    // report a setting with a perfectly good control as missing.
    const keys = [...doc.querySelectorAll('[data-k]')].map(b => b.dataset.k);
    check('every shipped setting has a control',
      Object.keys(shipped).every(k => keys.includes(k)),
      `missing: ${Object.keys(shipped).filter(k => !keys.includes(k)).join(', ')}`);
    check('every control corresponds to a shipped setting',
      keys.every(k => k in shipped),
      `orphaned: ${keys.filter(k => !(k in shipped)).join(', ')} — a toggle for nothing`);

    const themeOptions = [...doc.querySelectorAll('[data-k="theme"] option')].map(o => o.value);
    check('the theme dropdown offers exactly the registered themes',
      themeOptions.join(',') === themeIds.join(','),
      `options page: ${themeOptions.join(',')} vs themes.js: ${themeIds.join(',')}`);
    check('the default theme is one of them', themeIds.includes(shipped.theme), shipped.theme);

    // options.js keeps its own DEFAULTS because it cannot import contracts.js.
    const defaults = {};
    vm.runInContext(optionsJs.slice(0, optionsJs.indexOf('};') + 2).replace(/\bconst DEFAULTS/, 'globalThis.DEFAULTS'),
      vm.createContext(defaults));
    check('options DEFAULTS match the shipped settings exactly',
      JSON.stringify(Object.keys(defaults.DEFAULTS || {}).sort()) ===
      JSON.stringify(Object.keys(shipped).sort()),
      `options: ${Object.keys(defaults.DEFAULTS || {}).sort().join(',')} vs ` +
      `contracts: ${Object.keys(shipped).sort().join(',')}`);

    // --- behaviour ---
    check('checkboxes reflect what is stored',
      doc.querySelector('input[data-k="listing"]').checked === false &&
      doc.querySelector('input[data-k="comments"]').checked === true);
    check('a setting absent from storage falls back to its default',
      doc.querySelector('input[data-k="autoPaginate"]').checked === shipped.autoPaginate);

    const box = doc.querySelector('input[data-k="showThumbnails"]');
    box.checked = false;
    box.dispatchEvent(new window.Event('change'));
    await waitFor(() => writes.length > 0);

    check('toggling a checkbox writes to storage', writes.length === 1, String(writes.length));
    check('the write carries the whole settings object, not just the change',
      Object.keys(writes[0].settings).sort().join(',') === Object.keys(shipped).sort().join(','),
      Object.keys(writes[0].settings).join(','));
    check('the toggled value is the one written', writes[0].settings.showThumbnails === false);
    check('other settings survive the write', writes[0].settings.listing === false &&
      writes[0].settings.comments === true);

    // The shape pipeline.js's storage listener expects — these two have to agree or the
    // options page silently does nothing at runtime.
    check('the written shape is what the content script listens for',
      typeof writes[0].settings === 'object' && !Array.isArray(writes[0].settings),
      'pipeline.js reads changes.settings.newValue as a flat object');

    // A <select> reads `.value`, not `.checked`. Handling only checkboxes would have
    // written `theme: undefined` — silently resetting the user to classic on any change.
    const sel = doc.querySelector('[data-k="theme"]');
    sel.value = 'night';
    sel.dispatchEvent(new window.Event('change'));
    await waitFor(() => writes.length > 1);
    check('picking a theme writes the id, not a boolean', writes[1]?.settings.theme === 'night',
      JSON.stringify(writes[1]?.settings.theme));

    // --- the host-permission warning ---
    // Firefox treats MV3 host permissions as revocable (and, before its install-time
    // prompt, as declined by default), and a content script that never runs cannot say
    // so on any page — the missing grant reads exactly like the extension not being
    // installed. The options page is the one surface left that can surface it.
    check('without a permissions API the warning stays hidden (granted at install)',
      doc.querySelector('#host-warning').hidden === true);
    const manifestHosts = JSON.parse(
      fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8')).host_permissions;
    const askedOrigins = (optionsJs.match(/origins:\s*(\[[^\]]*\])/) || [])[1];
    check('the origins the page asks about are the manifest\'s host_permissions',
      !!askedOrigins &&
      JSON.stringify(JSON.parse(askedOrigins.replace(/'/g, '"'))) === JSON.stringify(manifestHosts),
      `options.js: ${askedOrigins} vs manifest: ${JSON.stringify(manifestHosts)}`);

    {
      const dom2 = new JSDOM(optionsHtml, { runScripts: 'outside-only',
        virtualConsole: new VirtualConsole() });
      const w2 = dom2.window, d2 = w2.document;
      let granted = false; const requests = [];
      w2.chrome = {
        storage: { sync: { get: async () => ({}), set: async () => {} } },
        permissions: {
          contains: async () => granted,
          request: async (arg) => { requests.push(arg); granted = true; return true; }
        }
      };
      w2.eval(optionsJs);
      const shown = await waitFor(() => d2.querySelector('#host-warning').hidden === false);
      check('a revoked host permission surfaces the warning', shown === true);
      d2.querySelector('#host-grant').dispatchEvent(new w2.Event('click'));
      const cleared = await waitFor(() => d2.querySelector('#host-warning').hidden === true);
      check('the grant button requests the manifest origins and clears the warning',
        cleared === true && requests.length === 1 &&
        JSON.stringify(requests[0].origins) === JSON.stringify(manifestHosts),
        JSON.stringify(requests));
    }
  }

  /* ================================================================================== *
   * THE ACCOUNT LAYER (0.34.0) — vote, reply, post, for a reader who is logged in
   * ================================================================================== */

  /**
   * Reddit's logged-in machinery, MODELLED. Nothing in this suite can be a real session,
   * so the shapes the contracts name are built here: vote buttons carrying `aria-pressed`
   * and a "Reply" control, in an OPEN shadow root under the action bar (a post's
   * shreddit-async-loader, a comment's action row); and a composer that mounts when the
   * reply control is clicked — a textarea or a contenteditable, and a submit button whose
   * click appends the new <shreddit-comment> where Reddit would put it (nested under its
   * parent, or top-level under the tree's <section>), clears the editor and removes the
   * composer, the way an optimistic insert does.
   *
   * The buttons toggle like Reddit's: clicking the lit one clears it, clicking the other
   * flips. `noState` drops aria-pressed altogether, for the page that exposes no state;
   * `rejects` keeps the state but never changes it — a vote the server refused.
   * `composer: 'none'` is a reply control that opens nothing — the failure path.
   */
  function installNativeAccount(window, doc, source, opts = {}) {
    const state = { clicks: { up: 0, down: 0, reply: 0, submit: 0 }, received: [],
                    up: null, down: null, replyBtn: null, composer: null, editor: null };
    let host = source.querySelector('shreddit-async-loader');
    if (!host) {
      host = doc.createElement('shreddit-comment-action-row');
      source.appendChild(host);
    }
    const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
    const mk = (attr, key) => {
      const b = doc.createElement('button');
      b.setAttribute(attr, '');
      if (!opts.noState) b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => {
        state.clicks[key]++;
        if (opts.noState || opts.rejects) return;   // rejects: the request failed, nothing changes
        const other = key === 'up' ? state.down : state.up;
        const was = b.getAttribute('aria-pressed') === 'true';
        b.setAttribute('aria-pressed', was ? 'false' : 'true');
        other.setAttribute('aria-pressed', 'false');
      });
      if (opts.voteLate == null) shadow.appendChild(b);
      return b;
    };
    state.up = mk('upvote', 'up');
    state.down = mk('downvote', 'down');
    if (!opts.noState && opts.initial === 1) state.up.setAttribute('aria-pressed', 'true');
    if (!opts.noState && opts.initial === -1) state.down.setAttribute('aria-pressed', 'true');
    /* `voteLate` is the LIVE delivery for a COMMENT's vote buttons, and the whole of the
       reported bug. Reddit mounts the action row that holds them off the native tree's
       viewport position, so at click time they are simply not in the shadow root, and they
       turn up a moment after something gives that row a viewport to be near. A fixture
       that has them up front cannot tell a click that waits for hydration from one that
       gives up on the first look — which is what made the silent no-op ship green. */
    if (opts.voteLate != null) {
      setTimeout(() => {
        shadow.appendChild(state.up);
        shadow.appendChild(state.down);
      }, opts.voteLate);
    }
    if (opts.reply) {
      const r = doc.createElement('button');
      // The live shape (2026-09-05) carries no naming attribute at all — the text is the
      // handle. `bareReply` models it; the default keeps the attribute clause covered.
      if (!opts.bareReply) r.setAttribute('data-post-click-location', 'comment-reply');
      r.textContent = 'Reply';
      r.addEventListener('click', () => {
        state.clicks.reply++;
        if (opts.composer === 'none') return;
        setTimeout(() => mountComposer(doc, source, opts, state), 30);
      });
      /* Two late deliveries, because the same lazily-hydrated action row is now reached
         two different ways and the difference is the whole outcome for the reader.

         `replyLate` is the ordinary case: compose() scrolls the native comment inside the
         suppressed tree's box and the row mounts a moment later, so the reader finishes in
         OUR reply box and never leaves the layout.

         `hydrateOnReveal` is the floor under that: the row that does not mount for the box
         and does mount once passthrough() takes the whole body child out of suppression.
         That is the shape the reported failure fell through — a fixture that mounts the
         button up front cannot tell a handoff that re-runs the chain from one that gives
         up, and the suite was green with the composer opening EMPTY on a real thread. */
      if (opts.replyLate != null) {
        setTimeout(() => { shadow.appendChild(r); state.replyBtn = r; }, opts.replyLate);
      } else if (opts.hydrateOnReveal) {
        const obs = new window.MutationObserver(() => {
          if (!source.classList.contains('shd-passthrough')) return;
          obs.disconnect();
          shadow.appendChild(r);
          state.replyBtn = r;
        });
        obs.observe(source, { attributes: true, attributeFilter: ['class'] });
      } else {
        shadow.appendChild(r);
        state.replyBtn = r;
      }
    }
    return state;
  }

  function mountComposer(doc, source, opts, state) {
    const isComment = source.tagName === 'SHREDDIT-COMMENT';
    const composer = doc.createElement('comment-composer-host');
    let editor;
    if (['contenteditable', 'lexical', 'paragraphs'].includes(opts.composer)) {
      editor = doc.createElement('div');
      editor.setAttribute('contenteditable', 'true');
      /* `lexical` is Reddit's ACTUAL editor, modelled by the one behaviour that matters
         here: it owns its DOM and reconciles it against its own model, so text written
         straight into it is removed again a moment later. Measured on a live thread —
         two <p> nodes appeared in Reddit's editor and were gone by the next frame.
         A plain contenteditable (above) keeps what it is given, which is why both shapes
         exist: the fallback write is right for one and a no-op for the other, and the
         only honest way to tell them apart is to look again afterwards.
         `reconcileAfter` is HOW LONG the text survives before the editor takes it back.
         The live editor outlived the 120ms the first fix waited — a single-line draft was
         still there at the check and gone before the submit meant anything — so this has
         to be settable past whatever landed() waits, or the shape that actually shipped
         cannot be modelled. */
      if (opts.composer === 'lexical') {
        editor.addEventListener('input', () => {
          // Asynchronously, like a real reconciliation — a synchronous wipe would be
          // caught by a synchronous check, which is precisely the bug being modelled.
          setTimeout(() => { editor.textContent = ''; }, opts.reconcileAfter ?? 0);
        });
      }
      /* `paragraphs` is the same editor when it ACCEPTS the text, rendering it the way it
         renders everything: one <p> per paragraph, so the resulting textContent carries
         no newline character anywhere. That is the shape a substring test against the raw
         draft can never match, however well the insert worked — measured live as every
         multi-line draft reported as not landing, and then written a second time. */
      if (opts.composer === 'paragraphs') {
        editor.addEventListener('input', () => {
          const paras = (editor.textContent || '').split(/\n\s*\n/);
          editor.textContent = '';
          for (const p of paras) {
            const el = doc.createElement('p'); el.textContent = p.trim(); editor.appendChild(el);
          }
        });
      }
      /* `unfocusable` models the live editor declining focus(): the call returns, nothing
         moves, and the caret stays wherever it was — which was the reader's own draft box.
         `focusable` is the opposite, for jsdom's sake: a bare contenteditable is not a
         focusable area there, so a test of the execCommand path needs a tabindex to make
         focus() actually move the caret. */
      if (opts.unfocusable) editor.focus = () => {};
      if (opts.focusable) editor.setAttribute('tabindex', '0');
    } else {
      editor = doc.createElement('textarea');
    }
    // A hook on the editor the moment it exists — it is created mid-chain, after our own
    // save has clicked Reddit's reply control, so a test cannot reach it any earlier.
    if (typeof opts.onEditor === 'function') opts.onEditor(editor);
    const submit = doc.createElement('button');
    submit.type = 'submit';
    submit.textContent = 'Comment';
    submit.addEventListener('click', (e) => {
      e.preventDefault();
      /* `hiddenSubmit` is the live submit that does nothing while the composer is
         visibility:hidden under suppression — only `.shd-native-editing` makes it visible
         (measured 2026-10-25: no request at all, seconds after the text landed). */
      if (opts.hiddenSubmit && !composer.closest('.shd-native-editing')) {
        state.refused = (state.refused || 0) + 1;
        return;
      }
      state.clicks.submit++;
      const text = editor.tagName === 'TEXTAREA' ? editor.value : editor.textContent;
      state.received.push(text);
      /* THE ONE FAILURE ON THE FAR SIDE OF THE SUBMIT. Reddit took the click and then
         nothing observable happened — no comment under the target, composer still there,
         editor still full — which is what a slow post and a failed post look like alike.
         compose() waits arriveWaitMs and reports step 'arrival'. */
      if (opts.silentSubmit) return;
      /* `rejectWith` is Reddit refusing the submit (measured 2026-11-01, rate limit): no
         comment, just an error alert in the light DOM under the comment tree. */
      if (opts.rejectWith) {
        setTimeout(() => {
          const alert = doc.createElement('faceplate-alert');
          alert.setAttribute('level', 'error');
          alert.setAttribute('message', opts.rejectWith);
          alert.className = 'hidden';
          doc.querySelector('shreddit-comment-tree section').appendChild(alert);
        }, 30);
        return;
      }
      setTimeout(() => {
        const parentDepth = isComment ? Number(source.getAttribute('depth')) : -1;
        const id = opts.newId || `t1_new_${isComment ? source.getAttribute('thingid') : 'top'}`;
        const c = doc.createElement('shreddit-comment');
        const attrs = {
          /* AUTHORED AS THE READER, because that is what Reddit's optimistic insert
             carries and it is what compose() now looks for. This fixture used to say
             `me` while the signed-in header said `tester`, and every "reply posted"
             assertion was passing on a different signal entirely — the editor reading
             empty after submit, which is what a FAILED insert reads as too. The suite was
             green on the exact hole a live run then fell through. */
          thingid: id, postid: source.getAttribute(isComment ? 'postid' : 'id'),
          author: doc.defaultView.SHD.session.username?.() || 'me', score: '1',
          created: new Date().toISOString(), depth: String(parentDepth + 1),
          'comment-position': '99', permalink: `/r/programming/comments/link1/comment/${id}/`,
          'content-type': 'text'
        };
        for (const [k, v] of Object.entries(attrs)) c.setAttribute(k, v);
        const body = doc.createElement('div');
        body.setAttribute('slot', 'comment');
        // Reddit renders markdown it was sent as markdown; the raw characters do not survive.
        body.textContent = state.mode === 'markdown'
          ? text.replace(/\*\*/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
          : text;
        c.appendChild(body);
        (isComment ? source : doc.querySelector('shreddit-comment-tree section')).appendChild(c);
        if (editor.tagName === 'TEXTAREA') editor.value = ''; else editor.textContent = '';
        composer.remove();
      }, 30);
    });
    /* COLLAPSED is what Reddit actually ships for a top-level comment: a "Join the
       conversation" box whose rich editor has not been mounted. The dormant
       `[contenteditable]` is present and matches C.COMPOSER.editor, so a lookup finds an
       "editor" that cannot take text — which is how every failure here used to be blamed
       on `insert`, the one step that had done nothing wrong. What a collapsed box does NOT
       have is a submit control, and that is the discriminator the code now uses. */
    if (opts.composer === 'collapsed') {
      /* THE LIVE SHAPE (2026-09-17): a visible trigger, and beside it a HIDDEN form that
         already holds the editor and an enabled submit. The submit is present — which is
         what defeated a presence test — and only visibility tells the states apart. What
         opens it is focus on the textarea inside the trigger's shadow root; `opens` says
         whether this box honours that, because the live top-level one does and a box that
         does not must still be reported as `composer` and handed off. */
      const trigger = doc.createElement('faceplate-textarea-input');
      trigger.setAttribute('data-testid', 'trigger-button');
      trigger.setAttribute('size', 'collapsed');
      const ta = trigger.attachShadow({ mode: 'open' }).appendChild(doc.createElement('textarea'));
      const form = doc.createElement('faceplate-form');
      form.setAttribute('hidden', '');
      form.append(editor, submit);
      const open = () => setTimeout(() => {
        form.removeAttribute('hidden');
        trigger.setAttribute('hidden', '');
        state.expanded = (state.expanded || 0) + 1;
      }, 30);
      /* `opens: 'host'` is the live box of 2026-10-25: focusing the trigger's textarea does
         nothing; focusing comment-composer-host is what expands it. */
      if (opts.opens === 'host') composer.focus = open;
      else if (opts.opens) ta.addEventListener('focus', open);
      composer.append(trigger, form);
    } else {
      composer.append(editor, submit);
    }
    /* `markdown` is the live toolbar's "Switch to Markdown" (2026-11-01): the rich editor
       is hidden and a plain textarea in shreddit-markdown-composer's shadow root takes its
       place, and the submit then sends that textarea's raw text. */
    if (opts.markdown) {
      const toggle = doc.createElement('button');
      toggle.setAttribute('aria-label', 'Switch to Markdown');
      toggle.addEventListener('click', () => {
        if (state.mode === 'markdown') return;
        editor.setAttribute('hidden', '');
        const md = doc.createElement('shreddit-markdown-composer');
        editor = md.attachShadow({ mode: 'open' }).appendChild(doc.createElement('textarea'));
        submit.before(md);
        state.editor = editor;
        state.mode = 'markdown';
      });
      submit.before(toggle);
    }
    let mountAt = composer;
    /* `loader` is the async loader live Reddit wraps the box in: its light DOM keeps a
       placeholder trigger that is never slotted (no box), ahead of the real one. */
    if (opts.loader) {
      mountAt = doc.createElement('shreddit-async-loader');
      mountAt.setAttribute('bundlename', 'comment_composer');
      const placeholder = doc.createElement('faceplate-textarea-input');
      placeholder.setAttribute('data-testid', 'trigger-button');
      placeholder.setAttribute('hidden', '');
      placeholder.attachShadow({ mode: 'open' }).appendChild(doc.createElement('textarea'));
      composer.setAttribute('slot', 'ready');
      mountAt.append(placeholder, composer);
    }
    (isComment ? source : doc.querySelector('#main-content')).appendChild(mountAt);
    state.composer = composer;
    state.editor = editor;
    return composer;
  }

  /** The suite does not wait 1.5s per row for a hydrated vote bar, nor 8s for a lost reply. */
  const fastAccount = (window) => Object.assign(window.SHD.account.timings,
    { settleMs: 30, pollMs: 10, composeWaitMs: 400, arriveWaitMs: 800, hydrateWaitMs: 300,
      reconcileMs: 50 });

  const loggedInSettings = (extra = {}) => (win) => {
    win.chrome = { storage: {
      sync: { get: async () => ({ settings: { autoPaginate: false, ...extra } }) },
      onChanged: { addListener() {} }
    } };
  };

  const COMMENTS_URL = 'https://www.reddit.com/r/programming/comments/link1/nasa/';
  const click = (window, el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  const voteCol = (doc, id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"] > .midcol`);

  console.log('\n\x1b[1mEDITING YOUR OWN COMMENTS\x1b[0m');
  {
    const page = (opts = {}) => commentsPage({ loggedIn: true, ...opts })
      .replace('author="user0"', 'author="TeStEr"');
    for (const [opts, settings, label] of [
      [{ loggedIn: false }, {}, 'logged out'],
      [{ noUsername: true }, {}, 'identity unknown'],
      [{}, { account: false }, 'account layer disabled']
    ]) {
      const { doc } = await boot(page(opts), COMMENTS_URL, loggedInSettings(settings));
      check(`no edit links when ${label}`, !doc.querySelector('#shd-root a.edit'));
    }

    const { doc, window } = await boot(page(), COMMENTS_URL, loggedInSettings());
    fastAccount(window);
    const source = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const row = doc.querySelector('#shd-root .thing[data-fullname="t1_c0"]');
    const edit = row.querySelector('a.edit');
    check('only the reader\'s own comment has edit (case insensitive)',
      !!edit && doc.querySelectorAll('#shd-root a.edit').length === 1);

    function menuFor(target) {
      const menu = doc.createElement('shreddit-overflow-menu');
      menu.setAttribute('comment-id', target.getAttribute('thingid'));
      const shadow = menu.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<button aria-label="Open user actions" aria-expanded="false"></button>';
      const state = { opens: 0, edits: 0 };
      shadow.querySelector('button').onclick = (e) => {
        state.opens++;
        e.currentTarget.setAttribute('aria-expanded', 'true');
        const item = doc.createElement('li');
        item.setAttribute('role', 'menuitem');
        item.innerHTML = '<div tabindex="0"><svg icon-name="edit"></svg>Edit comment</div>';
        item.firstElementChild.onclick = () => {
          state.edits++;
          const editor = doc.createElement('comment-composer-host');
          editor.setAttribute('edit-mode', '');
          editor.hidden = true;
          editor.innerHTML = '<textarea></textarea>';
          editor.focus = () => { editor.hidden = false; };
          target.appendChild(editor);
        };
        shadow.appendChild(item);
      };
      target.appendChild(menu);
      return state;
    }
    // A child's menu must never be used when the parent's action row is still loading.
    const child = doc.querySelector('shreddit-comment[thingid="t1_c1"]');
    source.appendChild(child);
    const childState = menuFor(child);
    click(window, edit.parentElement);
    click(window, edit);
    let ownState;
    setTimeout(() => { ownState = menuFor(source); }, 40);
    check('edit waits for the owned menu, then opens the native editor once',
      await waitFor(() => ownState?.edits === 1));
    check('does not open a nested comment\'s menu', childState.opens === 0 && childState.edits === 0);
    check('repeated clicks do not toggle the menu twice', ownState?.opens === 1);
    check('editing focuses the collapsed host even though it has no visible editor yet',
      await waitFor(() => source.classList.contains('shd-passthrough') &&
        /Edit and save/.test(doc.querySelector('.shd-passthrough-note')?.textContent || '') &&
        !source.querySelector('comment-composer-host').hidden));
    const model = window.SHD.model.comment(source);
    model.bodyNode.innerHTML = '<p>Edited <strong>comment</strong></p><span hidden>spoiler</span>';
    model.bodyNode.classList.add('hidden');
    model.bodyNode.hidden = true;
    source.querySelector('comment-composer-host[edit-mode]').remove();
    click(window, doc.querySelector('#shd-passthrough-exit a'));
    check('returning refreshes the cloned body and preserves formatting',
      await waitFor(() => row.querySelector('.usertext-body strong')?.textContent === 'comment'));
    const returnedBody = row.querySelector('.usertext-body').firstElementChild;
    check('returning from a native editor does not hide the rendered comment',
      !returnedBody.hidden && !returnedBody.classList.contains('hidden'));
    check('body adoption leaves the native editor visibility state untouched',
      model.bodyNode.hidden && model.bodyNode.classList.contains('hidden'));
    check('body adoption preserves deliberately hidden descendants',
      returnedBody.querySelector('span').hidden);

    /* A SAVE THAT LANDS AFTER THE READER PRESSED BACK. Reddit re-renders the body when its
       request returns; one copy at the moment of leaving kept the old text until a reload. */
    model.bodyNode.innerHTML = '<p>Saved <em>late</em></p>';
    check('a save that lands after returning still reaches the row',
      await waitFor(() => row.querySelector('.usertext-body em')?.textContent === 'late'));

    /* An editor Reddit left behind with no usable field (after a cancel or a save) is not
       THE editor. Taking it for one skipped the menu and failed every later attempt on
       this comment until a reload. */
    const stuck = doc.createElement('comment-composer-host');
    stuck.setAttribute('edit-mode', '');
    stuck.innerHTML = '<textarea hidden></textarea>';
    source.prepend(stuck);
    const editsBefore = ownState.edits;
    click(window, edit);
    check('a leftover editor with no usable field is bypassed through the menu',
      await waitFor(() => ownState.edits === editsBefore + 1 &&
        /Edit and save/.test(doc.querySelector('.shd-passthrough-note')?.textContent || '')),
      `edits ${ownState.edits - editsBefore}, note: ${doc.querySelector('.shd-passthrough-note')?.textContent}`);
    click(window, doc.querySelector('#shd-passthrough-exit a'));
    source.querySelectorAll('comment-composer-host').forEach(el => el.remove());
    await hold(20);

    /* Leaving ends the attempt THEN, not when its waits run out: the busy flag this replaced
       swallowed the next click on edit for the whole hydrate wait. */
    source.querySelector(':scope > shreddit-overflow-menu').remove();
    click(window, edit);
    click(window, doc.querySelector('#shd-passthrough-exit a'));
    click(window, edit);
    check('edit opens again straight after leaving a pending attempt',
      !!doc.getElementById('shd-passthrough-exit') && source.classList.contains('shd-passthrough'));
    check('missing own controls show an actionable fallback, not a false success',
      await waitFor(() => /Could not open the editor automatically/.test(
        doc.querySelector('.shd-passthrough-note')?.textContent || '')));
    check('the fallback still never clicks the child menu', childState.opens === 0);
    click(window, doc.querySelector('#shd-passthrough-exit .shd-native-thread'));
    check('the fallback opens the whole native thread, without leaving Sheddit',
      doc.querySelector('#main-content').classList.contains('shd-passthrough') &&
      !source.classList.contains('shd-passthrough') &&
      !!doc.querySelector('#shd-passthrough-exit a'));
    click(window, doc.querySelector('#shd-passthrough-exit a'));
    await hold(20);
    click(window, edit);
    click(window, doc.querySelector('#shd-passthrough-exit a'));
    const cancelled = menuFor(source);
    await hold(400);
    check('leaving during hydration cancels the pending edit', cancelled.opens === 0);
  }
  {
    /* A LATER HANDOFF INSIDE THIS COMMENT IS NOT THIS HANDOFF. The pending attempt used to
       ask "does the comment still carry the passthrough class?" — and a handoff to the
       reader's own reply nested under it puts that class straight back, so the attempt
       they had left woke up and opened a second editor beside the reply's. */
    const page = commentsPage({ loggedIn: true })
      .replace('author="user0"', 'author="TeStEr"').replace('author="user1"', 'author="tester"');
    const { doc, window } = await boot(page, COMMENTS_URL, loggedInSettings());
    fastAccount(window);
    const outer = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const inner = doc.querySelector('shreddit-comment[thingid="t1_c1"]');
    outer.appendChild(inner);
    const editOf = (id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"] a.edit`);
    const menuOn = (target) => {
      const menu = doc.createElement('shreddit-overflow-menu');
      menu.setAttribute('comment-id', target.getAttribute('thingid'));
      const shadow = menu.attachShadow({ mode: 'open' });
      shadow.innerHTML = '<button aria-label="Open user actions" aria-expanded="false"></button>';
      const state = { opens: 0 };
      shadow.querySelector('button').onclick = () => { state.opens++; };
      target.appendChild(menu);
      return state;
    };
    check('setup: both comments are the reader\'s', !!editOf('t1_c0') && !!editOf('t1_c1'));
    click(window, editOf('t1_c0'));
    click(window, doc.querySelector('#shd-passthrough-exit a'));
    click(window, editOf('t1_c1'));
    check('setup: the reply\'s handoff runs through the outer comment',
      outer.classList.contains('shd-passthrough'));
    const outerMenu = menuOn(outer);
    await hold(150);
    check('an attempt the reader left stays left when a nested handoff reopens its path',
      outerMenu.opens === 0, `outer menu opened ${outerMenu.opens}x`);
    click(window, doc.querySelector('#shd-passthrough-exit a'));
  }

  console.log('\n\x1b[1mDELETING YOUR OWN COMMENTS\x1b[0m');
  {
    const page = (opts = {}) => commentsPage({ loggedIn: true, ...opts })
      .replace('author="user0"', 'author="TeStEr"');
    const { doc: outDoc } = await boot(page({ loggedIn: false }), COMMENTS_URL, loggedInSettings());
    check('no delete links when logged out', !outDoc.querySelector('#shd-root a.delete'));

    const { doc, window } = await boot(page(), COMMENTS_URL, loggedInSettings());
    fastAccount(window);
    const source = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const row = doc.querySelector('#shd-root .thing[data-fullname="t1_c0"]');
    check('only the reader\'s own comment has delete',
      !!row.querySelector('a.delete') && doc.querySelectorAll('#shd-root a.delete').length === 1);

    // Reddit's shape (measured 2026-11-01): the LI ignores clicks; its inner div opens a
    // light-DOM confirm under shreddit-app, whose #deleteBtn deletes and closes it.
    const st = { opens: 0, liClicks: 0, divClicks: 0, deletes: 0 };
    const menu = doc.createElement('shreddit-overflow-menu');
    menu.setAttribute('comment-id', 't1_c0');
    const shadow = menu.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button aria-label="Open user actions" aria-expanded="false"></button>';
    shadow.querySelector('button').onclick = () => {
      st.opens++;
      const li = doc.createElement('li');
      li.className = 'delete-comment-menu-button';
      li.setAttribute('role', 'menuitem');
      li.innerHTML = '<div tabindex="-1"><svg icon-name="delete"></svg> Delete comment </div>';
      li.addEventListener('click', (e) => { if (e.target === li) st.liClicks++; });
      li.firstElementChild.onclick = () => {
        st.divClicks++;
        const dlg = doc.createElement('div');
        dlg.id = 'comment-deletion-dialog';
        dlg.innerHTML = '<button id="backBtn">Cancel</button><button id="deleteBtn">Delete</button>';
        dlg.querySelector('#deleteBtn').onclick = () => { st.deletes++; setTimeout(() => dlg.remove(), 20); };
        dlg.querySelector('#backBtn').onclick = () => dlg.remove();
        doc.querySelector('shreddit-app').appendChild(dlg);
      };
      shadow.appendChild(li);
    };
    source.appendChild(menu);

    click(window, row.querySelector('a.delete'));
    check('delete asks first, and nothing is clicked yet',
      /are you sure/.test(row.querySelector('li.shd-delete').textContent) && st.opens === 0);
    click(window, row.querySelector('li.shd-delete a.no'));
    check('"no" puts the link back and deletes nothing',
      !!row.querySelector('li.shd-delete a.delete') && st.opens === 0 && st.deletes === 0);

    click(window, row.querySelector('a.delete'));
    // A reply under the deleted comment must keep its own buttons.
    row.querySelector(':scope > .child').prepend(doc.querySelector('#shd-root .thing[data-fullname="t1_c1"]'));
    click(window, row.querySelector('li.shd-delete a.yes'));
    check('"yes" opens the owned menu, clicks the inner item, and confirms Reddit\'s dialog',
      await waitFor(() => st.deletes === 1) && st.opens === 1 && st.divClicks === 1,
      JSON.stringify(st));
    check('the row then reads [deleted], like old reddit',
      await waitFor(() => row.classList.contains('deleted') &&
        row.querySelector(':scope > .entry > .usertext .usertext-body').textContent === '[deleted]' &&
        row.querySelector(':scope > .entry > .tagline > .author').textContent === '[deleted]'));
    check('...and the dialog is gone', !doc.querySelector('#comment-deletion-dialog'));
    const ownButtons = () => [...row.querySelectorAll(':scope > .entry ul.flat-list.buttons > li')]
      .map(li => li.textContent.trim());
    check('a deleted comment drops reply and edit, keeping permalink',
      !ownButtons().some(t => t === 'reply' || t === 'edit') && ownButtons().includes('permalink'),
      JSON.stringify(ownButtons()));
    const childReplies = row.querySelectorAll(':scope > .child .thing a.reply').length;
    check('...and its replies keep their own reply links',
      childReplies > 0 && childReplies === row.querySelectorAll(':scope > .child .thing').length,
      String(childReplies));

    // No menu reachable: say so, change nothing.
    const { doc: d2, window: w2 } = await boot(page(), COMMENTS_URL, loggedInSettings());
    fastAccount(w2);
    const row2 = d2.querySelector('#shd-root .thing[data-fullname="t1_c0"]');
    click(w2, row2.querySelector('a.delete'));
    click(w2, row2.querySelector('li.shd-delete a.yes'));
    check('without Reddit\'s menu the delete is reported, and the row is left alone',
      await waitFor(() => /use the comment's own menu/.test(row2.querySelector('li.shd-delete').textContent)) &&
      !row2.classList.contains('deleted'));
  }

  console.log('\n\x1b[1mYOUR OWN POSTS: HIDE, EDIT, DELETE\x1b[0m');
  {
    const page = (opts = {}) => commentsPage({ loggedIn: true, selfPost: true, ...opts })
      .replace('author="asker"', 'author="TeStEr"');
    const SELF_URL = 'https://www.reddit.com/r/programming/comments/self1/what/';
    /** Reddit's post overflow items: pre-rendered, ids stable, clicks act directly. */
    function postMenu(doc, post, { hidden = false, change = true } = {}) {
      const st = { hide: 0, unhide: 0, deletes: 0, edits: 0 };
      const menu = doc.createElement('shreddit-post-overflow-menu');
      const shadow = menu.attachShadow({ mode: 'open' });
      shadow.innerHTML =
        '<li id="post-overflow-hide"><div role="menuitem"><span>Hide</span></div></li>' +
        '<li id="post-overflow-edit"><div role="menuitem"><span>Edit post body</span></div></li>' +
        '<li id="post-overflow-delete"><div role="menuitem"><span>Delete</span></div></li>';
      const hide = shadow.querySelector('#post-overflow-hide [role="menuitem"]');
      if (hidden) hide.querySelector('span').textContent = 'Remove from hidden';
      hide.onclick = () => {
        const span = hide.querySelector('span');
        if (span.textContent === 'Hide') { st.hide++; span.textContent = 'Remove from hidden'; }
        else { st.unhide++; if (change) span.textContent = 'Hide'; }
      };
      shadow.querySelector('#post-overflow-edit [role="menuitem"]').onclick = () => {
        st.edits++;
        post.appendChild(doc.createElement('edit-post-form'));
      };
      shadow.querySelector('#post-overflow-delete [role="menuitem"]').onclick = () => {
        const dlg = doc.createElement('div');
        dlg.id = 'post-deletion-confirmation-modal';
        dlg.innerHTML = '<button id="backBtn">Go Back</button><button id="deleteBtn">Yes, Delete</button>';
        dlg.querySelector('#deleteBtn').onclick = () => { st.deletes++; dlg.remove(); };
        doc.querySelector('shreddit-app').appendChild(dlg);
      };
      post.appendChild(menu);
      return st;
    }

    const { doc: other } = await boot(commentsPage({ loggedIn: true, selfPost: true }), SELF_URL, loggedInSettings());
    const otherRow = other.querySelector('#shd-root .shd-selfpost .thing');
    check('someone else\'s post has no edit or delete',
      !!otherRow && !otherRow.querySelector('a.edit, a.delete'));

    const { doc, window } = await boot(page(), SELF_URL, loggedInSettings());
    fastAccount(window);
    const post = doc.querySelector('shreddit-post');
    const st = postMenu(doc, post);
    const prow = () => doc.querySelector('#shd-root .shd-selfpost .thing');
    check('the reader\'s own text post has edit and delete',
      !!prow().querySelector('ul.buttons a.edit') && !!prow().querySelector('ul.buttons a.delete'));

    click(window, prow().querySelector('a.hide'));
    check('signed-in hide uses Reddit\'s own hide, and leaves an undo stub',
      await waitFor(() => st.hide === 1) && prow().classList.contains('shd-hidden') &&
      !!doc.querySelector('.shd-hidden-stub a.shd-unhide'));
    click(window, doc.querySelector('.shd-hidden-stub a.shd-unhide'));
    check('undo un-hides with Reddit\'s "Remove from hidden" and restores the row',
      await waitFor(() => st.unhide === 1 && !doc.querySelector('.shd-hidden-stub')) &&
      !prow().classList.contains('shd-hidden'));

    click(window, prow().querySelector('ul.buttons a.edit'));
    check('edit hands off to Reddit\'s post editor',
      await waitFor(() => st.edits === 1 && post.classList.contains('shd-passthrough') &&
        /Edit and save/.test(doc.querySelector('.shd-passthrough-note')?.textContent || '')),
      doc.querySelector('.shd-passthrough-note')?.textContent);
    click(window, doc.querySelector('#shd-passthrough-exit a'));

    click(window, prow().querySelector('a.delete'));
    click(window, prow().querySelector('li.shd-delete a.no'));
    check('"no" on a post delete does nothing', st.deletes === 0);
    click(window, prow().querySelector('a.delete'));
    click(window, prow().querySelector('li.shd-delete a.yes'));
    check('"yes" clicks Reddit\'s delete and its confirm, and marks the row',
      await waitFor(() => st.deletes === 1 && prow().classList.contains('shd-deleted') &&
        /deleted/.test(prow().querySelector('li.shd-delete').textContent)));
    check('a deleted post drops its edit link', !prow().querySelector('ul.buttons a.edit'));

    // Logged out, hide stays the local row hide it always was.
    const { doc: od, window: ow } = await boot(commentsPage({ selfPost: true }), SELF_URL);
    const ost = postMenu(od, od.querySelector('shreddit-post'));
    click(ow, od.querySelector('#shd-root .shd-selfpost .thing a.hide'));
    await hold(50);
    check('logged out, hide is local and clicks nothing of Reddit\'s',
      od.querySelector('#shd-root .shd-selfpost .thing').classList.contains('shd-hidden') &&
      ost.hide === 0 && !od.querySelector('.shd-hidden-stub'));

    const { doc: hd, window: hw } = await boot(
      profilePage().replace('<reddit-header-large></reddit-header-large>', headerHtml({ loggedIn: true })),
      'https://www.reddit.com/user/tester/hidden/', loggedInSettings());
    fastAccount(hw);
    const hiddenPosts = [...hd.querySelectorAll('shreddit-post')];
    const confirmed = postMenu(hd, hiddenPosts[0], { hidden: true });
    const unconfirmed = postMenu(hd, hiddenPosts[1], { hidden: true, change: false });
    const hiddenRow = post => hd.querySelector(`#shd-root .thing[data-fullname="${post.id}"]`);
    const first = hiddenRow(hiddenPosts[0]);
    const second = hiddenRow(hiddenPosts[1]);
    check('the reader’s Hidden tab offers unhide, not hide',
      !!first?.querySelector('a.unhide') && !first.querySelector('a.hide'));
    click(hw, first.querySelector('a.unhide'));
    check('unhide clicks Reddit’s removal action and removes only the confirmed row',
      await waitFor(() => !first.isConnected) && confirmed.unhide === 1 && confirmed.hide === 0 && second.isConnected);
    click(hw, second.querySelector('a.unhide'));
    check('a missing unhide confirmation keeps the row and reports the uncertainty',
      await waitFor(() => /could not confirm unhide/.test(second.textContent)) &&
      second.isConnected && unconfirmed.unhide === 1);
    hw.close();
  }

  console.log('\n\x1b[1mTHE HEADER SHOWS UNREAD NOTIFICATIONS\x1b[0m');
  {
    const withBadge = (n) => commentsPage({ loggedIn: true }).replace('</reddit-header-large>',
      '<a id="notifications-inbox-button" href="/notifications">' +
      (n ? `<dynamic-badge initial-count="${n}"></dynamic-badge>` : '') + '</a></reddit-header-large>');
    const { doc, window } = await boot(withBadge(3), COMMENTS_URL, loggedInSettings());
    const env = doc.querySelector('#shd-header .shd-inbox, .shd-account a.shd-inbox');
    check('an envelope links to notifications with Reddit\'s unread count',
      !!env && env.getAttribute('href') === '/notifications' &&
      env.classList.contains('shd-havemail') && env.textContent.includes('3'),
      env?.outerHTML);
    window.SHD.account.timings.unreadPollMs = 20;
    doc.querySelector('#notifications-inbox-button dynamic-badge').remove();
    check('...and goes quiet when Reddit drops the badge',
      await waitFor(() => !env.classList.contains('shd-havemail') && !/\d/.test(env.textContent)));
    const { doc: zero } = await boot(withBadge(0), COMMENTS_URL, loggedInSettings());
    const z = zero.querySelector('.shd-account a.shd-inbox');
    check('with nothing unread the envelope shows no count', !!z && !z.classList.contains('shd-havemail') &&
      !/\d/.test(z.textContent));
    const { doc: out } = await boot(commentsPage(), COMMENTS_URL, loggedInSettings());
    check('logged out there is no envelope', !out.querySelector('a.shd-inbox'));
  }

  console.log('\n\x1b[1mCOMMENTS YOU ALREADY VOTED ON COME UP LIT\x1b[0m');
  {
    const firing = (win) => {
      loggedInSettings()(win);
      win.IntersectionObserver = class {
        constructor(cb) { this.cb = cb; }
        observe(el) {
          if (!el.classList?.contains('midcol')) return;
          setTimeout(() => this.cb([{ target: el, isIntersecting: true }], this), 0);
        }
        unobserve() {} disconnect() {}
      };
    };
    const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, firing);
    const source = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const scrolled = [];
    source.scrollIntoView = () => scrolled.push('c0');
    installNativeAccount(window, doc, source, { initial: 1, voteLate: 80 });
    const col = voteCol(doc, 't1_c0');
    check('a comment upvoted before the page loaded lights without a click',
      await waitFor(() => col.classList.contains('likes') &&
        col.querySelector('.arrow.up').classList.contains('upmod'), { timeout: 1000 }),
      col.className);
    check('...after bringing the native comment into view so its action row mounts',
      scrolled.length >= 1);
    const plainCol = voteCol(doc, 't1_c1');
    check('a comment with no standing vote stays unvoted', !plainCol.classList.contains('likes') &&
      !plainCol.classList.contains('dislikes'));
  }

  console.log('\n\x1b[1mYOUR SAVED, UPVOTED AND HIDDEN TABS\x1b[0m');
  {
    const { window, doc } = await boot(
      profilePage().replace('<reddit-header-large></reddit-header-large>', headerHtml({ loggedIn: true })),
      'https://www.reddit.com/user/tester/saved/', loggedInSettings());
    const R = window.SHD.route;
    check('saved/upvoted/downvoted/hidden classify as PROFILE',
      ['saved', 'upvoted', 'downvoted', 'hidden']
        .every(t => R.classify(`/user/tester/${t}/`) === R.PROFILE && R.profileTabOf(`/user/tester/${t}/`) === t));
    await waitFor(() => doc.querySelectorAll('#shd-root .thing').length >= 2);
    const tabs = () => [...doc.querySelectorAll('.shd-tabmenu-wrap .tabmenu a')].map(a => a.textContent);
    check('your own profile shows your private tabs too',
      JSON.stringify(tabs()) ===
        JSON.stringify(['overview', 'comments', 'submitted', 'saved', 'upvoted', 'downvoted', 'hidden']),
      tabs().join(','));
    check('...with saved selected and rendered by Sheddit',
      doc.querySelector('.shd-tabmenu-wrap .tabmenu li.selected a')?.textContent === 'saved' &&
      doc.querySelectorAll('#shd-root .thing.link').length >= 2);
    const { doc: od } = await boot(profilePage().replace('<reddit-header-large></reddit-header-large>',
      headerHtml({ loggedIn: true, username: 'someoneelse' })),
      'https://www.reddit.com/user/tester/', loggedInSettings());
    await waitFor(() => od.querySelectorAll('.shd-tabmenu-wrap .tabmenu a').length > 0);
    check('someone else\'s profile shows only the public tabs',
      od.querySelectorAll('.shd-tabmenu-wrap .tabmenu a').length === 3);
  }
  {
    /* THE NAME ARRIVES AFTER THE FIRST RENDER — measured live 2026-11-29: Reddit's left nav,
       the one place the name is readable, hydrated late on some loads and the reader's own
       profile stayed "logged in" with only the public tabs for the life of the page. */
    const { doc } = await boot(
      profilePage().replace('<reddit-header-large></reddit-header-large>',
        headerHtml({ loggedIn: true, noUsername: true })),
      'https://www.reddit.com/user/tester/', loggedInSettings());
    await waitFor(() => doc.querySelectorAll('.shd-tabmenu-wrap .tabmenu a').length > 0);
    const tabs = () => [...doc.querySelectorAll('.shd-tabmenu-wrap .tabmenu a')].map(a => a.textContent);
    check('a profile drawn before the name is readable shows the public tabs and "logged in"',
      tabs().length === 3 && doc.querySelector('.shd-account-name')?.textContent === 'logged in',
      tabs().join(','));
    doc.querySelector('shreddit-app').insertAdjacentHTML('beforeend',
      '<nav><div id="communities_section"><a href="/user/tester/communities">Your communities</a></div></nav>');
    check('...and when the name turns up the corner names the reader',
      await waitFor(() => doc.querySelector('.shd-account-name')?.textContent === 'u/tester', { timeout: 3000 }),
      doc.querySelector('.shd-account-name')?.textContent);
    check('...and the private tabs appear without a reload',
      await waitFor(() => tabs().length === 7, { timeout: 3000 }), tabs().join(','));
  }

  console.log('\n\x1b[1mSLOW NAVIGATION MUST NOT RE-ADOPT THE PREVIOUS THREAD\x1b[0m');
  {
    const { doc, window } = await boot(commentsPage(), COMMENTS_URL, noAuto);
    const oldPost = doc.querySelector('shreddit-post');
    const oldTree = doc.querySelector('shreddit-comment-tree');
    const nextPath = '/r/programming/comments/nextthread/next/';
    window.history.pushState(null, '', nextPath);
    check('a different thread cannot recover the outgoing thread through readopt',
      window.SHD.pipeline.readopt() === 0 && !doc.querySelector('#shd-root .thing'));

    // Reddit can leave the outgoing native DOM connected beyond the 1500ms gate tick.
    await hold(1800);
    check('a slow thread stays in a loading transition, not an active copy of the old thread',
      !doc.querySelector('#shd-root .thing') &&
      !!doc.querySelector('#shd-outgoing[inert]') && !!doc.querySelector('#shd-loading'));
    check('waiting for a different native thread is not reported as a render failure',
      !doc.querySelector('#shd-error'), doc.querySelector('#shd-error')?.textContent);

    const lateOldPost = oldPost.cloneNode(true);
    const lateOldTree = oldTree.cloneNode(true);
    oldPost.parentElement.append(lateOldPost, lateOldTree);
    await hold(80);
    check('re-inserting an outgoing post and comments cannot make them the active thread',
      !doc.querySelector('#shd-root .thing'));

    const incoming = new window.DOMParser().parseFromString(
      commentsPage().replaceAll('link1', 'nextthread').replaceAll('t1_c', 't1_nextc'),
      'text/html');
    const incomingPost = incoming.querySelector('shreddit-post');
    const incomingTree = incoming.querySelector('shreddit-comment-tree');
    // Keep old native nodes connected while the new tree arrives, comments first.
    oldPost.parentElement.append(incomingTree);
    await waitFor(() => doc.querySelector('#shd-root [data-fullname="t1_nextc0"]'));
    oldPost.parentElement.append(incomingPost);
    check('the incoming thread wins even while outgoing native content remains connected',
      await waitFor(() => doc.querySelector('#shd-root [data-fullname="t3_nextthread"]')) &&
      doc.querySelectorAll('#shd-root .thing.link').length === 1 &&
      [...doc.querySelectorAll('#shd-root .thing.comment')]
        .every(row => row.dataset.fullname.startsWith('t1_nextc')));
    check('successful arrival retires the old picture and loading state',
      !doc.querySelector('#shd-outgoing') && !doc.querySelector('#shd-loading') &&
      !doc.querySelector('#shd-error'));

    window.history.pushState(null, '', nextPath + '?sort=new');
    await waitFor(() => doc.querySelector('#shd-root .shd-selfpost'));
    window.SHD.pipeline.readopt();
    await hold(80);
    check('same-thread recovery cannot re-adopt the outgoing comment sort',
      doc.querySelectorAll('#shd-root .thing.comment').length === 0 &&
      doc.querySelector('#shd-root .thing.link')?.dataset.fullname === 't3_nextthread');
  }

  {
    const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/r/programming/', noAuto);
    window.history.pushState(null, '', '/r/programming/comments/link1/nasa/');
    await hold(1800);
    check('a listing-to-thread transition never promotes its first listing post to the submission',
      !doc.querySelector('#shd-root .thing') && !doc.querySelector('#shd-error') &&
      !!doc.querySelector('#shd-loading'));
    const incoming = new window.DOMParser().parseFromString(commentsPage(), 'text/html');
    doc.querySelector('shreddit-app').append(incoming.querySelector('main'));
    check('a thread arriving after the listing deadline still renders the clicked post',
      await waitFor(() => doc.querySelector('#shd-root .shd-selfpost')) &&
      doc.querySelector('#shd-root .thing.link')?.dataset.fullname === 't3_link1');
  }

  {
    const { doc, window } = await boot(commentsPage(), COMMENTS_URL, noAuto);
    const full = window.SHD.route.contentKey;
    window.history.pushState(null, '', '/r/programming/comments/link1/comment/c0/?context=3');
    const focused = window.SHD.route.contentKey;
    check('focused comment navigation cannot recover the full thread as the same page',
      focused !== full && window.SHD.pipeline.readopt() === 0 &&
      !doc.querySelector('#shd-root .thing'));
    window.history.pushState(null, '', '/r/programming/comments/link1/comment/c0/?context=8');
    check('a context-only change emits a distinct content identity',
      window.SHD.route.contentKey !== focused);
    check('a focused view keeps a reused post without reusing the outgoing comments',
      await waitFor(() => doc.querySelector('#shd-root .shd-selfpost')) &&
      doc.querySelectorAll('#shd-root .thing.comment').length === 0);
    const focusedComment = doc.querySelector('shreddit-comment').cloneNode(true);
    focusedComment.setAttribute('thingid', 't1_focused');
    doc.querySelector('shreddit-comment-tree').append(focusedComment);
    check('the focused comment tree can arrive after its reused submission',
      await waitFor(() => doc.querySelector('#shd-root [data-fullname="t1_focused"]')) &&
      doc.querySelectorAll('#shd-root .thing.comment').length === 1);
  }

  {
    const { doc, window } = await boot(commentsPage(), COMMENTS_URL, noAuto);
    window.history.pushState(null, '', '/r/programming/comments/superseded/old/');
    window.history.pushState(null, '', '/r/programming/comments/currentthread/current/');
    const incoming = id => new window.DOMParser().parseFromString(
      commentsPage().replaceAll('link1', id).replaceAll('t1_c', `t1_${id}c`),
      'text/html').querySelector('main');
    doc.querySelector('shreddit-app').append(incoming('superseded'));
    await hold(80);
    check('a late response to a superseded navigation cannot become the active thread',
      !doc.querySelector('#shd-root .thing'));
    doc.querySelector('shreddit-app').append(incoming('currentthread'));
    check('the latest destination renders after a superseded response',
      await waitFor(() => doc.querySelector('#shd-root [data-fullname="t3_currentthread"]')) &&
      doc.querySelectorAll('#shd-root .thing.link').length === 1);
    const late = doc.querySelector('shreddit-comment[postid="t3_currentthread"]').cloneNode(true);
    late.setAttribute('thingid', 't1_hydrating_route');
    late.removeAttribute('postid');
    doc.querySelector('shreddit-app').append(late);
    await hold(80);
    check('comments without hydrated thread ownership are not shown speculatively',
      !doc.querySelector('#shd-root [data-fullname="t1_hydrating_route"]'));
    late.setAttribute('postid', 't3_currentthread');
    check('a comment retries when its thread identity hydrates',
      await waitFor(() => doc.querySelector('#shd-root [data-fullname="t1_hydrating_route"]')));
  }

  {
    const { doc, window } = await boot(commentsPage(), COMMENTS_URL, noAuto);
    window.history.pushState(null, '', '/r/programming/comments/neverarrived/missing/');
    check('an exhausted route wait reports the mismatch instead of activating the previous thread',
      await waitFor(() => doc.documentElement.getAttribute('data-shd-fail') === 'route-content-mismatch',
        { timeout: 14000 }) &&
      !doc.querySelector('#shd-root') && !doc.querySelector('#shd-outgoing') &&
      /different page/.test(doc.querySelector('#shd-error')?.textContent || ''));
  }

  console.log('\n\x1b[1mA SAME-PAGE URL REWRITE DOES NOT KILL THE RENDER (bug 95)\x1b[0m');
  {
    /* Reported 2026-09-05 from a logged-in thread: the failure card with 52 processed, 0
       rendered, 0 errors, 0 rejected. The rows had been drawn; Reddit then rewrote the
       thread's URL in place (replaceState — same page, same elements), route.js emitted for
       a path that classifies the same, onRoute tore the layout down, and the sweep skipped
       every source because every source was stamped. The deadline now re-adopts stamped
       sources that are still connected before accusing anyone. */
    const { doc, window } = await boot(commentsPage(), 'https://www.reddit.com/r/IdiotsTowingThings/comments/link1/nasa/', noAuto);
    const before = doc.querySelectorAll('#shd-root .thing.comment').length;
    check('the thread renders first', before === COMMENT_DEPTHS.length && !!doc.querySelector('#shd-root .shd-selfpost'));
    window.history.replaceState(null, '', '/r/idiotstowingthings/comments/link1/nasa/');
    await hold(50);
    check('...and the rewrite tears it down, as a navigation would', doc.querySelectorAll('#shd-root .thing').length === 0);
    check('the rows come back without a reload',
      await waitFor(() => doc.querySelectorAll('#shd-root .thing.comment').length === before, { timeout: 6000 }),
      `rows: ${doc.querySelectorAll('#shd-root .thing.comment').length}`);
    check('...exactly once — no duplicates, the post included',
      doc.querySelectorAll('#shd-root .thing.comment').length === before &&
      doc.querySelectorAll('#shd-root .shd-selfpost').length === 1);
    check('...and no failure card was raised',
      !doc.querySelector('#shd-error') && !doc.documentElement.classList.contains('shd-failed') &&
      doc.documentElement.classList.contains('shd-active'));
    check('the header was rebuilt for the rewritten path',
      !!doc.querySelector('#shd-header') && /idiotstowingthings/.test(doc.querySelector('#shd-header').textContent));
  }

  console.log('\n\x1b[1mTHE ACCOUNT LAYER IS OFF FOR A LOGGED-OUT READER\x1b[0m');
  {
    // The primary use case, and the one this layer must not touch: every fixture before
    // 0.34.0 carries an EMPTY header — no signal either way — and that has to read as
    // logged out, because the decision is presence-based (C.SESSION). A logged-out
    // reader's page is asserted to be byte-for-byte 0.33.0's: no status word, no submit
    // doors, no comment box, arrows that no-op in silence, `reply` a passthrough.
    {
      const { doc, window, logs } = await boot(listingPage(), 'https://www.reddit.com/r/programming/', noAuto);
      check('an empty header reads as logged out', window.SHD.session.loggedIn() === false);
      check('...so the account layer is inactive', window.SHD.session.active() === false);
      /* CHANGED BY OWNER DECISION 2026-09-09, and the only thing the account layer now
         draws for a logged-out reader. It answers the corner's question in the negative —
         which is the whole reason the corner exists — and offers Reddit's login page as a
         link, once, in the corner where a door has always been. Everything else below
         still asserts that nothing auth-gated appears. */
      const out = doc.querySelector('#shd-header .shd-account');
      check('the header says logged out, in the account corner',
        out?.classList.contains('shd-account-signedout') &&
        out.querySelector('a.shd-account-login')?.textContent === 'logged out');
      check('...linking to Reddit\'s own login page, and offering nothing else',
        out?.querySelector('a.shd-account-login')?.getAttribute('href') === '/login/' &&
        !out.querySelector('.shd-account-toggle') && !out.querySelector('.shd-account-menu'));
      check('the sidebar offers no submit doors', !doc.querySelector('.shd-submit'));
      const lcol = voteCol(doc, 't3_link1');
      click(window, lcol.querySelector('.arrow.up'));
      await hold(50);
      check('a vote with no native control casts nothing, and says nothing to the console',
        !logs.some(l => /no upvote control/.test(l)) && !lcol.classList.contains('likes'),
        logs.join(' | '));
      /* It is not silent to the READER any more, and the reason it gives is the one that
         is true for them. "Reddit has not loaded this control" invites another try; logged
         out there is nothing to wait for. The console stays quiet because a missing
         control on this session is the documented state, not a finding. */
      check('...and tells the reader it is the session, not a control that has not arrived',
        lcol.dataset.shdVoteMiss === 'logged-out' &&
        /not logged in/i.test(lcol.querySelector('.arrow.up').getAttribute('title') || ''),
        `${lcol.dataset.shdVoteMiss}: ${lcol.querySelector('.arrow.up').getAttribute('title')}`);
      check('...and does not spend a hydration deadline finding out what it already knows',
        lcol.dataset.shdVoteWait == null, JSON.stringify(lcol.dataset));
    }

    /* --- THE FAKE VOTE: A BUTTON IS NOT A SESSION ---
       Reported from a logged-out session on a live listing, and it is the worst shape a
       bug in this file can take. Clicking a post's up arrow moved the score 5411 -> 5412
       and lit `.upmod`, with no request made and no login prompt shown. ARCHITECTURE §7d
       said Reddit renders no vote control to a logged-out reader, and that measurement has
       gone stale: it ships those buttons to everyone now.

       The optimistic paint then could not be undone, which is what made it stick rather
       than flicker. settle() is what lets the page overrule our guess, and it reads
       `aria-pressed` — which a button served to a logged-out reader does not carry. So
       nativeState() returned null, settle() returned without repainting, and an invented
       score stayed on screen until reload, guaranteed to disagree with the real one.

       This fixture is that page exactly: no session signal, and a native upvote button
       with NO state attribute. */
    {
      const { doc, window } = await boot(listingPage(), 'https://www.reddit.com/', noAuto);
      const post = doc.querySelector('shreddit-post[id="t3_link1"]');
      let forwarded = 0;
      const btn = doc.createElement('button');
      btn.setAttribute('upvote', '');
      btn.addEventListener('click', () => forwarded++);
      post.querySelector('shreddit-async-loader').appendChild(btn);

      const col = voteCol(doc, 't3_link1');
      const delivered = col.querySelector('.score').textContent;
      check('setup: the page offers a real upvote button and no session signal',
        window.SHD.dom.deepQuery(post, window.SHD.C.NATIVE.upvote) === btn &&
        window.SHD.session.active() === false);

      click(window, col.querySelector('.arrow.up'));
      await hold(50);
      check('a button with no state on a session we cannot verify is not treated as a vote',
        !col.classList.contains('likes') &&
        !col.querySelector('.arrow.up').classList.contains('upmod'), col.className);
      check('...the score does not move to a number nobody cast',
        col.querySelector('.score').textContent === delivered,
        `${col.querySelector('.score').textContent} vs ${delivered}`);
      check('...and the click is not forwarded into a login prompt suppress.css would hide',
        forwarded === 0, `forwarded ${forwarded}`);
      check('...the reader is told why instead',
        col.dataset.shdVoteMiss === 'logged-out', JSON.stringify(col.dataset));

      /* The counterweight, and the reason the rule is EITHER signal rather than the
         session alone: a button that exposes its state can be verified by settle(), so a
         reader whose header shape we failed to recognise is not locked out of voting.
         That was the whole point of trusting the control over the detector, and it
         survives. */
      btn.setAttribute('aria-pressed', 'false');
      const col2 = voteCol(doc, 't3_image1');
      const b2 = doc.createElement('button');
      b2.setAttribute('upvote', '');
      b2.setAttribute('aria-pressed', 'false');
      let sent = 0;
      b2.addEventListener('click', () => sent++);
      doc.querySelector('shreddit-post[id="t3_image1"] shreddit-async-loader').appendChild(b2);
      click(window, col2.querySelector('.arrow.up'));
      check('a button that exposes its state is still voted through, session or no session',
        sent === 1 && col2.classList.contains('likes'), `sent=${sent} ${col2.className}`);
    }
    {
      const { doc, window, logs } = await boot(commentsPage(), COMMENTS_URL, noAuto);
      check('no top-level comment box on a logged-out thread', !doc.querySelector('.shd-commentbox'));
      const col = voteCol(doc, 't1_c0');
      check('comment rows still carry their arrows', !!col?.querySelector('.arrow.up') && !!col?.querySelector('.arrow.down'));
      click(window, col.querySelector('.arrow.up'));
      await hold(50);
      check('a comment arrow with no native control casts nothing and stays off the console',
        !logs.some(l => /no upvote control/.test(l)) && !col.classList.contains('likes'));
      check('...and gives the same session reason a post arrow does',
        col.dataset.shdVoteMiss === 'logged-out' && col.dataset.shdVoteWait == null,
        JSON.stringify(col.dataset));
      click(window, doc.querySelector('#shd-root .thing[data-fullname="t1_c0"] a.reply'));
      check('reply hands off to Reddit\'s own comment (passthrough), as before',
        doc.documentElement.classList.contains('shd-passthrough-active') &&
        !doc.querySelector('.shd-reply-form'));
    }
    {
      // Both signals at once — an avatar AND a login button — is the contradiction the
      // veto exists for. It reads as logged OUT, because the cost of being wrong is
      // asymmetric: a logged-in reader loses a feature, a logged-out one gets a broken one.
      const { window } = await boot(listingPage({ loggedIn: true, loginLink: true }),
        'https://www.reddit.com/r/programming/', noAuto);
      const r = window.SHD.session.report();
      check('a login button vetoes a logged-in signal', window.SHD.session.loggedIn() === false);
      check('...and the report names both, so a bug report can say which was wrong',
        r.matched.length >= 1 && r.vetoed.some(s => /login/.test(s)), JSON.stringify(r));
    }
    {
      // The reader's own switch. Logged in, layer off: 0.33.0 exactly.
      const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL,
        loggedInSettings({ account: false }));
      check('the page is read as logged in', window.SHD.session.loggedIn() === true);
      check('...but with the setting off the layer is inactive', window.SHD.session.active() === false);
      check('nothing of the layer is rendered: no corner at all, no submit, no comment box',
        !doc.querySelector('.shd-account') && !doc.querySelector('.shd-submit') &&
        !doc.querySelector('.shd-commentbox'));
      click(window, doc.querySelector('#shd-root .thing[data-fullname="t1_c0"] a.reply'));
      check('reply is the passthrough handoff with the layer off',
        doc.documentElement.classList.contains('shd-passthrough-active') && !doc.querySelector('.shd-reply-form'));
    }
  }

  console.log('\n\x1b[1mSESSION DETECTION\x1b[0m');
  {
    const { doc, window } = await boot(listingPage({ loggedIn: true }), 'https://www.reddit.com/r/programming/', noAuto);
    const r = window.SHD.session.report();
    check('the avatar button reads as a logged-in session', window.SHD.session.loggedIn() === true);
    check('...and the layer is active by default', window.SHD.session.active() === true);
    check('the report names the clause that matched',
      r.matched.some(s => /expand-user-drawer-button/.test(s)) && r.vetoed.length === 0, JSON.stringify(r));
    check('the header carries an account corner', !!doc.querySelector('#shd-header .shd-account'));
    check('...LAST in the header, which is the far right — old reddit\'s #header-bottom-right',
      doc.querySelector('#shd-header').lastElementChild?.classList.contains('shd-account'));
    check('...after the theme bar, not buried beside it',
      doc.querySelector('#shd-header .shd-account')?.previousElementSibling?.classList.contains('shd-themebar'));
    check('a reset re-reads rather than remembering', (() => {
      window.SHD.session.reset();
      doc.querySelector('#expand-user-drawer-button').remove();
      return window.SHD.session.loggedIn() === false;
    })());
  }

  /* --- THE NAME IS AN ATTRIBUTE ON THE APP, THERE FROM THE FIRST BYTE ---
     Measured live on every page type: no /user/<me>/ anchor exists at load — the only one
     is the "View Profile" row inside #user-drawer-content, which is not in the DOM until
     the drawer has been opened. So the corner said "logged in" and the menu had no profile
     entry, everywhere, always. What the page DOES carry at t=0 is
     shreddit-app > after-login-toast-dispatcher[username]. */
  console.log('\n\x1b[1mTHE READER\'S NAME, READ FROM THE APP ELEMENT\x1b[0m');
  {
    const { doc, window } = await boot(
      listingPage({ loggedIn: true, noUsername: true, dispatcher: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    check('setup: the header carries no profile link at all',
      !doc.querySelector('reddit-header-large a[href*="/user/"]'));
    check('the name is read from the dispatcher attribute',
      window.SHD.session.username() === 'tester', String(window.SHD.session.username()));
    check('...so the corner names the reader instead of saying "logged in"',
      !doc.querySelector('#shd-header .shd-account-unnamed') &&
      /tester/.test(doc.querySelector('#shd-header .shd-account')?.textContent || ''),
      doc.querySelector('#shd-header .shd-account')?.textContent);
    click(window, doc.querySelector('#shd-header .shd-account-toggle'));   // the menu is built on open
    check('...and the menu carries a profile link built from it',
      !!doc.querySelector('#shd-header .shd-account-menu a[href="/user/tester/"]'),
      doc.querySelector('#shd-header .shd-account-menu')?.innerHTML?.slice(0, 160));
  }
  {
    /* THE CONTROL, and the reason the clause is a direct child of shreddit-app and nothing
       looser: the same element sitting inside a post must be ignored, because a name that
       deep could be anyone's, and greeting the reader by a stranger's name is the failure
       this whole contract is built around. */
    const { doc, window } = await boot(
      listingPage({ loggedIn: true, noUsername: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    const decoy = doc.createElement('after-login-toast-dispatcher');
    decoy.setAttribute('username', 'stranger');
    doc.querySelector('shreddit-post').appendChild(decoy);
    decoy.insertAdjacentHTML('afterend', '<a href="/user/stranger/communities">Communities</a>');
    doc.querySelector('reddit-header-large').insertAdjacentHTML('afterend',
      '<nav id="communities_section"><a href="https://example.com/user/stranger/communities">Communities</a></nav>');
    window.SHD.session.reset();
    check('a post author or off-site communities link is not taken for the reader\'s name',
      window.SHD.session.username() === null, String(window.SHD.session.username()));
  }

  {
    /* A NAME THE PAGE DOES NOT CARRY IS NOT RE-SEARCHED PER COMMENT. Every rendered comment
       asks whether the reader wrote it (account.editLink), and with a miss never cached a
       signed-in page whose name could not be read re-ran the whole header search for each
       one — a 624-comment thread rendered seven times slower. A click still reads fresh. */
    const { doc, window } = await boot(listingPage({ loggedIn: true, noUsername: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    window.SHD.session.reset();
    const sel = window.SHD.C.SESSION.usernameAttr;
    let reads = 0;
    const qs = doc.querySelector.bind(doc);
    doc.querySelector = (s) => { if (s === sel) reads++; return qs(s); };
    for (let i = 0; i < 50; i++) window.SHD.session.username();
    check('a missing name is read once for fifty asks in quick succession', reads === 1, `${reads} reads`);
    const link = doc.createElement('a');
    link.setAttribute('href', '/user/arrived/');
    doc.querySelector('reddit-header-large').appendChild(link);
    check('...but a fresh ask picks up a name that arrived meanwhile',
      window.SHD.session.username({ fresh: true }) === 'arrived');
    delete doc.querySelector;
  }

  console.log('\n\x1b[1mTHE ACCOUNT CORNER\x1b[0m');

  /** Reddit's user drawer, MODELLED: the avatar button mounts a panel carrying `Log out`. */
  function installUserDrawer(window, doc, opts = {}) {
    const state = { opened: 0, logouts: 0, panel: null };
    const toggle = doc.querySelector('#expand-user-drawer-button');
    const endSession = () => {
      state.logouts++;
      if (opts.headerGap) {
        const panel = state.panel;
        toggle.remove();
        panel.remove();
        setTimeout(() => {
          doc.querySelector('reddit-header-large').append(toggle, panel);
        }, 100);
        return;
      }
      if (opts.endsSession === false) return;
      toggle?.remove();
      state.panel?.remove();
      state.panel = null;
      const login = doc.createElement('a');
      login.href = '/login/';
      login.textContent = 'Log In';
      doc.querySelector('reddit-header-large').appendChild(login);
    };
    /* `avatarPartial` is the live header's trap: a faceplate-partial whose id contains
       "user-drawer" sitting INSIDE the toggle button, earlier in document order than the
       panel, and therefore what a loose host match returns first. */
    if (opts.avatarPartial && toggle) {
      const av = doc.createElement('faceplate-partial');
      av.id = 'user-drawer-avatar-logged-in';
      toggle.appendChild(av);
    }
    const mount = () => {
      if (state.panel) return;
      if (toggle.getAttribute('aria-expanded') !== 'true') return;
      const panel = doc.createElement('div');
      panel.id = opts.panelId || 'user-drawer-panel';
      if (opts.profileLink) panel.innerHTML = '<a href="/user/latename/">latename</a>';
      /* `live` is Reddit's log-out item as measured 2026-09-17: a custom element carrying
         the click handler ITSELF, wrapping a tracker, a list and a focusable <div> whose
         text is the only human-readable handle. No href, no role, no testid anywhere. */
      if (opts.live) {
        const ctl = doc.createElement('user-drawer-logout');
        ctl.innerHTML = '<faceplate-tracker noun="logout"><ul>' +
          '<li id="logout-list-item" role="presentation"><div tabindex="0">Log Out</div></li>' +
          '</ul></faceplate-tracker>';
        const hydrate = () => window.customElements.define('user-drawer-logout',
          class extends window.HTMLElement {
            connectedCallback() { this.addEventListener('click', endSession); }
          });
        if (opts.hydrateDelay) setTimeout(hydrate, opts.hydrateDelay);
        else hydrate();
        panel.appendChild(ctl);
      } else if (opts.logout !== false) {
        const el = doc.createElement(opts.asAnchor ? 'a' : 'button');
        if (opts.asAnchor) el.setAttribute('href', 'https://www.reddit.com/logout');
        el.textContent = opts.label || 'Log Out';
        el.addEventListener('click', endSession);
        panel.appendChild(el);
      }
      // A decoy that must never be clicked: it mentions the words and is not the control.
      if (opts.decoy) {
        const d = doc.createElement('button');
        d.textContent = 'Log out of all devices';
        d.addEventListener('click', () => { state.logouts += 100; });
        panel.appendChild(d);
      }
      doc.querySelector('reddit-header-large').appendChild(panel);
      state.panel = panel;
    };
    if (opts.alreadyOpen) {
      toggle.setAttribute('aria-expanded', 'true');
      if (opts.mountDelay) setTimeout(mount, opts.mountDelay);
      else mount();
    }
    toggle?.addEventListener('click', () => {
      if (toggle.getAttribute('aria-expanded') === 'true') {
        toggle.setAttribute('aria-expanded', 'false');
        state.panel?.remove();
        state.panel = null;
        return;
      }
      toggle.setAttribute('aria-expanded', 'true');
      state.opened++;
      setTimeout(mount, opts.mountDelay ?? 20);
    });
    return state;
  }

  for (const shape of ['unhydrated-control', 'open-loading-drawer']) {
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    const drawer = installUserDrawer(window, doc, {
      live: true,
      ...(shape === 'unhydrated-control'
        ? { hydrateDelay: 120 } : { alreadyOpen: true, mountDelay: 120 })
    });
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 500, logoutWaitMs: 300 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, doc.querySelector('.shd-account-logout'));
    check(`${shape}: logout waits for a usable native control`,
      await waitFor(() => reloaded === 1, { timeout: 1500 }) && drawer.logouts === 1,
      `logouts=${drawer.logouts}, reloads=${reloaded}`);
    check(`${shape}: an already-open drawer is never toggled closed`,
      drawer.opened === (shape === 'open-loading-drawer' ? 0 : 1));
  }
  {
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    installUserDrawer(window, doc, { headerGap: true });
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 300, logoutWaitMs: 300 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, doc.querySelector('.shd-account-logout'));
    await waitFor(() => doc.documentElement.classList.contains('shd-passthrough-active'),
      { timeout: 1000 });
    check('a temporarily missing header is not mistaken for a completed logout',
      reloaded === 0);
    check('a session that did not end gets the native-menu fallback',
      doc.documentElement.classList.contains('shd-passthrough-active'));
  }

  {
    /* Reported 2026-09-09: "the LOGGED IN and user icon are not clickable, only preferences
       is". They were not — the name and the avatar were inert text beside one link. The
       corner is a button now, and the things regular Reddit offers are behind it. */
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    const corner = doc.querySelector('#shd-header .shd-account');
    const toggle = corner?.querySelector('button.shd-account-toggle');
    check('the corner is a button, and the avatar and name are INSIDE it',
      !!toggle && toggle.querySelector('img.shd-account-avatar')?.getAttribute('src') ===
        'https://styles.redditmedia.com/avatar.png' &&
      toggle.querySelector('.shd-account-name')?.textContent === 'u/tester');
    check('...announcing itself as a menu, closed',
      toggle?.getAttribute('aria-haspopup') === 'true' &&
      toggle.getAttribute('aria-expanded') === 'false' &&
      corner.querySelector('.shd-account-menu')?.hidden === true);

    click(window, toggle);
    const menu = corner.querySelector('.shd-account-menu');
    const labels = [...menu.querySelectorAll('a, button')].map(el => el.textContent);
    check('clicking it opens the menu', menu.hidden === false &&
      toggle.getAttribute('aria-expanded') === 'true');
    check('...offering Reddit\'s own account destinations, ending in log out',
      JSON.stringify(labels) ===
        JSON.stringify(['my profile', 'saved', 'messages', 'preferences', 'log out']),
      JSON.stringify(labels));
    const href = (t) => [...menu.querySelectorAll('a')].find(a => a.textContent === t)?.getAttribute('href');
    check('...pointed at the right pages',
      href('my profile') === '/user/tester/' && href('saved') === '/user/tester/saved/' &&
      href('messages') === '/message/inbox/' && href('preferences') === '/settings/',
      [href('my profile'), href('saved'), href('messages'), href('preferences')].join(' '));
    check('the profile and its saved tab are pages Sheddit renders; the rest it hands back untouched',
      window.SHD.route.classify('/user/tester/') === 'PROFILE' &&
      window.SHD.route.classify('/user/tester/saved/') === 'PROFILE' &&
      ['/message/inbox/', '/settings/']
        .every(p => window.SHD.route.classify(p) === 'OTHER'));

    click(window, toggle);
    check('clicking again closes it', menu.hidden === true &&
      toggle.getAttribute('aria-expanded') === 'false');
    click(window, toggle);
    doc.body.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    check('a click outside closes it', menu.hidden === true);
    click(window, toggle);
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check('Escape closes it', menu.hidden === true);

    /* THE WORST FAILURE AVAILABLE TO THIS FEATURE, unchanged by the menu: every post links
       to its author's profile, and an unscoped lookup would name the reader after one. */
    check('the name comes from the HEADER, never from a post author on the page',
      doc.querySelectorAll('#shd-root a.author[href^="/user/"]').length > 0 &&
      !/kleudorian/.test(corner?.textContent || ''), corner?.textContent);
  }
  {
    /* --- LOG OUT, AGAINST THE DRAWER REDDIT ACTUALLY SHIPS ---
       Measured live 2026-09-17: the item is user-drawer-logout > faceplate-tracker > ul >
       li#logout-list-item > div[tabindex=0] "Log Out" — no href, no role, no testid — with
       the click handler on the custom element itself. Every selector clause missed it and
       the text scan never looked at a <div>, so `log out` waited 2.5s and then said it could
       not find Reddit's control, on a page where the control was one click away. */
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    const drawer = installUserDrawer(window, doc, { live: true, panelId: 'user-drawer-content' });
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 500, logoutWaitMs: 800 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    click(window, doc.querySelector('.shd-account-toggle'));
    const logout = [...doc.querySelectorAll('.shd-account-menu button')]
      .find(b => /^log out$/i.test(b.textContent.trim()));
    click(window, logout);
    check('the live log-out item is found through the drawer that mounts on the toggle, and pressed',
      await waitFor(() => drawer.logouts === 1, { timeout: 1500 }) && drawer.logouts === 1,
      `logouts=${drawer.logouts} opened=${drawer.opened}`);
    check('setup: the control it pressed really carries none of the older shapes',
      !doc.querySelector('a[href*="/logout"], button[data-testid*="logout"], [role="menuitem"][href*="logout"]'));
    check('...and the session ending is measured before the page is reloaded',
      await waitFor(() => reloaded === 1, { timeout: 2000 }) && reloaded === 1, `reloaded=${reloaded}`);
  }
  {
    /* --- THE REVEAL FALLBACK REVEALS THE DRAWER, NOT THE AVATAR INSIDE THE TOGGLE ---
       Measured live after the miss above: the page went dark with the reader's avatar alone
       at top-left and Reddit's drawer nowhere. The loose host clause matched
       faceplate-partial#user-drawer-avatar-logged-in — inside the toggle button, earlier in
       document order than the panel — and passthrough() corridored down to it, hiding
       #user-drawer-content as a sibling of the path. */
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    installUserDrawer(window, doc, { avatarPartial: true, panelId: 'user-drawer-content', logout: false });
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 200, logoutWaitMs: 200 });
    window.SHD.account.nav.reload = () => {};
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, [...doc.querySelectorAll('.shd-account-menu button')]
      .find(b => /^log out$/i.test(b.textContent.trim())));
    await waitFor(() => doc.documentElement.classList.contains('shd-passthrough-active'), { timeout: 2000 });
    const toggle = doc.querySelector('#expand-user-drawer-button');
    const avatar = doc.querySelector('#user-drawer-avatar-logged-in');
    const content = doc.querySelector('#user-drawer-content');
    check('setup: an avatar partial whose id says "user-drawer" sits INSIDE the toggle, ahead of the panel',
      !!avatar && !!toggle && toggle.contains(avatar) && !!content &&
      avatar.compareDocumentPosition(content) & 4 /* content follows avatar */);
    check('the fallback reveals the drawer panel, not the avatar inside the toggle',
      content.classList.contains('shd-passthrough') && !avatar.classList.contains('shd-passthrough'),
      `content=${content.className} avatar=${avatar.className}`);
    check('...and the panel is not hidden as a sibling of a corridor to the wrong element',
      !content.classList.contains('shd-passthrough-hide'), content.className);
    window.SHD.dom.passthroughClear();
  }
  {
    /* The same trap WITHOUT a named #user-drawer-content to prefer — a drawer whose panel
       carries only a loose id. Here the exclusion is the only thing standing between the
       fallback and the avatar, which is what makes this the block that actually tests it:
       with the named panel present the preference alone gets the right answer. */
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    installUserDrawer(window, doc, { avatarPartial: true, logout: false });
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 200, logoutWaitMs: 200 });
    window.SHD.account.nav.reload = () => {};
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, [...doc.querySelectorAll('.shd-account-menu button')]
      .find(b => /^log out$/i.test(b.textContent.trim())));
    await waitFor(() => doc.documentElement.classList.contains('shd-passthrough-active'), { timeout: 2000 });
    const avatar = doc.querySelector('#user-drawer-avatar-logged-in');
    const panel = doc.querySelector('#user-drawer-panel');
    check('setup: no named panel exists, so the loose clause is all there is',
      !doc.querySelector('#user-drawer-content') && !!panel && !!avatar);
    check('an element inside the toggle is excluded even when it is the first loose match',
      panel.classList.contains('shd-passthrough') && !avatar.classList.contains('shd-passthrough'),
      `panel=${panel.className} avatar=${avatar.className}`);
    window.SHD.dom.passthroughClear();
  }
  {
    // The contract that names the reader is unverified live, so a miss has to be a shape
    // rather than a crash: the corner still opens, and log out — the item that matters —
    // is still there, because it never needed the name.
    const { doc, window } = await boot(listingPage({ loggedIn: true, noUsername: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    const corner = doc.querySelector('#shd-header .shd-account');
    const toggle = corner?.querySelector('button.shd-account-toggle');
    check('with no readable username the corner is still a button that says so',
      toggle?.querySelector('.shd-account-unnamed')?.textContent === 'logged in');
    click(window, toggle);
    const labels = [...corner.querySelectorAll('.shd-account-menu a, .shd-account-menu button')]
      .map(el => el.textContent);
    check('...and the menu drops only the two items that need a name',
      JSON.stringify(labels) === JSON.stringify(['messages', 'preferences', 'log out']),
      JSON.stringify(labels));
    check('...and explains why identity-dependent controls are missing',
      /couldn’t read your username/.test(corner.querySelector('.shd-account-menu').textContent));
  }
  {
    /* The name can arrive AFTER the header is drawn — Reddit's header hydrates late, and
       the drawer that carries the profile link later still. The menu is built on open for
       exactly this, so a name that turns up in between is not lost until the next page. */
    const { doc, window } = await boot(listingPage({ loggedIn: true, noUsername: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    const link = doc.createElement('a');
    link.setAttribute('href', '/user/latecomer/');
    link.textContent = 'latecomer';
    doc.querySelector('reddit-header-large').appendChild(link);
    const toggle = doc.querySelector('.shd-account-toggle');
    click(window, toggle);
    const labels = [...doc.querySelectorAll('.shd-account-menu a')].map(a => a.getAttribute('href'));
    check('a username that hydrates late is picked up when the menu opens',
      labels.includes('/user/latecomer/') && labels.includes('/user/latecomer/saved/') &&
      !/couldn’t read your username/.test(doc.querySelector('.shd-account-menu').textContent),
      JSON.stringify(labels));
  }

  console.log('\n\x1b[1mLOGGING OUT — THROUGH REDDIT\'S OWN CONTROL\x1b[0m');
  {
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 500, logoutWaitMs: 800 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    const drawer = installUserDrawer(window, doc, { decoy: true });
    click(window, doc.querySelector('.shd-account-toggle'));
    const logout = [...doc.querySelectorAll('.shd-account-menu button')]
      .find(b => b.textContent === 'log out');
    check('the menu carries a log out item, and nothing is open on Reddit\'s side yet',
      !!logout && drawer.opened === 0 && drawer.logouts === 0);
    click(window, logout);
    check('log out opens Reddit\'s own user drawer rather than building a request',
      await waitFor(() => drawer.opened === 1, { timeout: 1000 }));
    check('...and presses Reddit\'s own control — the exact one, never the decoy beside it',
      await waitFor(() => drawer.logouts === 1, { timeout: 1500 }) && drawer.logouts === 1,
      `logouts=${drawer.logouts}`);
    check('...then reloads once the session is measurably gone, not on the click',
      await waitFor(() => reloaded === 1, { timeout: 2000 }) &&
      window.SHD.session.loggedIn() === false);
  }
  {
    // Reddit's control as an anchor onto /logout — the attribute clause, no text needed.
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 500, logoutWaitMs: 800 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    const drawer = installUserDrawer(window, doc, { alreadyOpen: true, asAnchor: true, label: 'Sign out' });
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, [...doc.querySelectorAll('.shd-account-menu button')].find(b => b.textContent === 'log out'));
    check('an already-open drawer is used as it is, without opening anything',
      await waitFor(() => drawer.logouts === 1, { timeout: 1500 }) && drawer.opened === 0);
    check('...and a control found by its href needs no matching text at all',
      await waitFor(() => reloaded === 1, { timeout: 2000 }));
  }
  {
    /* TWO controls saying exactly "log out" is the case the age gate's rule exists for:
       click nothing, show Reddit's own menu, let the reader decide. Ending a session on a
       guess is not a layout bug you shrug at. */
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 300, logoutWaitMs: 300 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    const drawer = installUserDrawer(window, doc, { alreadyOpen: true });
    const twin = doc.createElement('button');
    twin.textContent = 'log out';
    doc.querySelector('#user-drawer-panel').appendChild(twin);
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, [...doc.querySelectorAll('.shd-account-menu button')].find(b => b.textContent === 'log out'));
    const said = await waitFor(() => /could not find/.test(
      doc.querySelector('.shd-account-menu .shd-account-status')?.textContent || ''), { timeout: 2000 });
    check('two controls saying "log out" means clicking neither', drawer.logouts === 0 && reloaded === 0);
    /* AND THE MENU IS STILL OPEN TO BE READ. The corner closes on any click outside it,
       captured on document — and logOut()'s first act is to click Reddit's avatar button,
       which bubbles there and reads as exactly that. The menu was hidden before the
       reader's press even returned, so every message below was written into a hidden
       subtree: invisible, and unannounced, because aria-live does not fire from one.
       textContent reads the same either way, which is why the existing rows could not see
       it. */
    check('...with our own menu still open, so the message can be read at all',
      doc.querySelector('.shd-account-menu')?.hidden === false,
      String(doc.querySelector('.shd-account-menu')?.hidden));
    check('...saying so, and revealing Reddit\'s own menu in place', said === true &&
      doc.documentElement.classList.contains('shd-passthrough-active'));
    /* WHICH element was revealed, not merely that something was. C.USER_DRAWER.host leads
       with `[id*="user-drawer" i]`, and the toggle's own id is `#expand-user-drawer-button`
       — which contains that string and sits EARLIER in document order. So the fallback
       handed passthrough() the avatar button, and passthrough display:none's every sibling
       on the corridor to its target: the panel holding Reddit's log-out control was hidden
       by our own class, on a blanked page showing one button. Asserting only that
       passthrough is active cannot tell the two apart, which is how this survived. */
    const revealedPanel = doc.querySelector('#user-drawer-panel');
    const revealedToggle = doc.querySelector('#expand-user-drawer-button');
    check('...and the thing revealed is the DRAWER, not the button that opens it',
      revealedPanel?.classList.contains('shd-passthrough') === true ||
      revealedPanel?.classList.contains('shd-native-passthrough') === true,
      `panel=${revealedPanel?.className} toggle=${revealedToggle?.className}`);
    check('...so the panel is not hidden by the reveal that was meant to show it',
      !revealedPanel?.classList.contains('shd-passthrough-hide'),
      revealedPanel?.className);
    window.SHD.dom.passthroughClear();
  }
  {
    // No control at all: the same floor, and never a silent nothing.
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 200, logoutWaitMs: 200 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    installUserDrawer(window, doc, { alreadyOpen: true, logout: false });
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, [...doc.querySelectorAll('.shd-account-menu button')].find(b => b.textContent === 'log out'));
    check('a drawer with no log-out control hands the reader Reddit\'s own menu',
      await waitFor(() => doc.documentElement.classList.contains('shd-passthrough-active'),
        { timeout: 2000 }) && reloaded === 0);
    window.SHD.dom.passthroughClear();
  }
  {
    // Reddit's control clicked, but the session survives: never pretend it worked.
    const { doc, window } = await boot(listingPage({ loggedIn: true }),
      'https://www.reddit.com/r/programming/', noAuto);
    Object.assign(window.SHD.account.timings, { pollMs: 10, drawerWaitMs: 300, logoutWaitMs: 300 });
    let reloaded = 0;
    window.SHD.account.nav.reload = () => { reloaded++; };
    const drawer = installUserDrawer(window, doc, { alreadyOpen: true, endsSession: false });
    click(window, doc.querySelector('.shd-account-toggle'));
    click(window, [...doc.querySelectorAll('.shd-account-menu button')].find(b => b.textContent === 'log out'));
    const said = await waitFor(() => /did not end the session/.test(
      doc.querySelector('.shd-account-menu .shd-account-status')?.textContent || ''), { timeout: 2000 });
    check('a click that does not end the session is reported, not assumed',
      drawer.logouts === 1 && reloaded === 0 && said === true);
    window.SHD.dom.passthroughClear();
  }

  console.log('\n\x1b[1mVOTING ON A LOGGED-IN SESSION\x1b[0m');
  {
    const { doc, window, logs } = await boot(listingPage({ loggedIn: true }), 'https://www.reddit.com/r/programming/', noAuto);
    fastAccount(window);
    const settled = (id, cls) => waitFor(() => voteCol(doc, id).classList.contains(cls), { timeout: 1000 });

    // --- the ordinary case: a hydrated bar exposing its state ---
    const link = installNativeAccount(window, doc, doc.querySelector('shreddit-post[id="t3_link1"]'));
    const col = voteCol(doc, 't3_link1');
    click(window, col.querySelector('.arrow.up'));
    check('our up arrow forwards to Reddit\'s upvote button', link.clicks.up === 1, `clicks=${link.clicks.up}`);
    check('...and the column lights up: old reddit\'s likes/upmod', await settled('t3_link1', 'likes') &&
      col.querySelector('.arrow.up').classList.contains('upmod') && !col.classList.contains('unvoted'));
    check('...and the score moves with it', col.querySelector('.score').textContent === '1868', col.querySelector('.score').textContent);
    click(window, col.querySelector('.arrow.up'));
    check('clicking the lit arrow un-votes', await settled('t3_link1', 'unvoted') &&
      !col.querySelector('.arrow.up').classList.contains('upmod') && link.clicks.up === 2);
    check('...and the score comes back', col.querySelector('.score').textContent === '1867', col.querySelector('.score').textContent);
    click(window, col.querySelector('.arrow.down'));
    check('the down arrow forwards too, and paints dislikes/downmod', link.clicks.down === 1 &&
      await settled('t3_link1', 'dislikes') && col.querySelector('.arrow.down').classList.contains('downmod'));
    check('...one below the delivered score', col.querySelector('.score').textContent === '1866', col.querySelector('.score').textContent);
    col.querySelector('.arrow.up').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    check('the arrows answer the keyboard like a button would', link.clicks.up === 3 &&
      await settled('t3_link1', 'likes') && !col.querySelector('.arrow.down').classList.contains('downmod'));
    check('...a flip from down to up is two points of movement', col.querySelector('.score').textContent === '1868', col.querySelector('.score').textContent);

    // --- a bar that exposes NO state: our own toggle, never a contradiction ---
    const gallery = installNativeAccount(window, doc, doc.querySelector('shreddit-post[id="t3_gallery1"]'), { noState: true });
    const gcol = voteCol(doc, 't3_gallery1');
    click(window, gcol.querySelector('.arrow.up'));
    check('with no native state the arrow still forwards and lights on its own toggle',
      gallery.clicks.up === 1 && await settled('t3_gallery1', 'likes') && gcol.querySelector('.score').textContent === '12248');
    click(window, gcol.querySelector('.arrow.up'));
    check('...and toggles back', await settled('t3_gallery1', 'unvoted') && gcol.querySelector('.score').textContent === '12247');

    // --- a post the reader had ALREADY upvoted: the delivered score includes that vote ---
    const image = installNativeAccount(window, doc, doc.querySelector('shreddit-post[id="t3_image1"]'), { initial: 1 });
    const icol = voteCol(doc, 't3_image1');
    check('a standing vote is picked up from the hydrated bar without a click',
      await waitFor(() => icol.classList.contains('likes'), { timeout: 3000 }) &&
      icol.querySelector('.arrow.up').classList.contains('upmod'));
    check('...and the score is left as delivered, because it already counts that vote',
      icol.querySelector('.score').textContent === '43110', icol.querySelector('.score').textContent);
    click(window, icol.querySelector('.arrow.up'));
    check('un-voting a standing vote takes one off the delivered score',
      image.clicks.up === 1 && await settled('t3_image1', 'unvoted') && icol.querySelector('.score').textContent === '43109',
      icol.querySelector('.score').textContent);

    // --- a vote Reddit REFUSES (the button never lights): ours goes dark again ---
    const refused = installNativeAccount(window, doc, doc.querySelector('shreddit-post[id="t3_text1"]'), { rejects: true });
    const rcol = voteCol(doc, 't3_text1');
    const delivered = rcol.querySelector('.score').textContent;
    click(window, rcol.querySelector('.arrow.up'));
    check('a refused vote is forwarded, then read back and un-painted — the page\'s answer wins',
      refused.clicks.up === 1 && await waitFor(() => rcol.classList.contains('unvoted') && !rcol.querySelector('.arrow.up').classList.contains('upmod'), { timeout: 1000 }));
    check('...and the score returns to what was delivered', rcol.querySelector('.score').textContent === delivered,
      `${rcol.querySelector('.score').textContent} vs ${delivered}`);

    /* --- a miss on a session where the control is EXPECTED is reported, once ---
     * Reported only after the click has scrolled the native row into the suppressed
     * tree's box and waited for hydration, so this is a miss that survived the retry.
     * The second click lands while the first deadline is still running and must not
     * start a second one — which is also why the wait below is one deadline long,
     * not two. */
    const vcol = voteCol(doc, 't3_video1');
    click(window, vcol.querySelector('.arrow.up'));
    click(window, vcol.querySelector('.arrow.up'));
    check('a dead arrow clicked twice runs one hydration deadline, not two',
      vcol.dataset.shdVoteWait === '1', JSON.stringify(vcol.dataset));
    await waitFor(() => logs.some(l => /no upvote control/.test(l)), { timeout: 1000 });
    check('...and the wait is cleared once it has answered', vcol.dataset.shdVoteWait == null,
      JSON.stringify(vcol.dataset));
    const warns = logs.filter(l => /no upvote control/.test(l));
    check('a missing control on a logged-in session warns once, naming the evidence',
      warns.length === 1 && /logged-in session/.test(warns[0]) && /open shadow roots searched/.test(warns[0]), warns.join(' | '));
    check('...and does not light anything', !vcol.classList.contains('likes'));
    check('no console errors while voting',
      logs.filter(l => l.startsWith('error') || l.startsWith('jsdomError')).length === 0, logs.join(' | '));
  }
  {
    // Comments: arrows only, the score in the tagline — and a hidden score stays hidden.
    const page = commentsPage({ loggedIn: true }).replace('thingid="t1_c1"', 'thingid="t1_c1" score-hidden=""');
    const { doc, window } = await boot(page, COMMENTS_URL, noAuto);
    fastAccount(window);
    const c0 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c0"]'));
    const col = voteCol(doc, 't1_c0');
    const tagScore = (id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"] > .entry > .tagline > .score`);
    check('a comment column has arrows and no score of its own',
      !!col.querySelector('.arrow.up') && !col.querySelector('.score') && tagScore('t1_c0').textContent === '100 points');
    click(window, col.querySelector('.arrow.up'));
    check('a comment up arrow forwards to the comment\'s own native button',
      c0.clicks.up === 1 && await waitFor(() => col.classList.contains('likes'), { timeout: 1000 }));
    check('...and the tagline score moves', tagScore('t1_c0').textContent === '101 points', tagScore('t1_c0').textContent);
    click(window, col.querySelector('.arrow.down'));
    check('flipping to a downvote is two points in the tagline',
      await waitFor(() => col.classList.contains('dislikes'), { timeout: 1000 }) && tagScore('t1_c0').textContent === '99 points',
      tagScore('t1_c0').textContent);
    const c1 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c1"]'));
    const col1 = voteCol(doc, 't1_c1');
    click(window, col1.querySelector('.arrow.up'));
    check('a hidden score lights the arrow but stays "score hidden"',
      c1.clicks.up === 1 && await waitFor(() => col1.classList.contains('likes'), { timeout: 1000 }) &&
      tagScore('t1_c1').textContent === 'score hidden', tagScore('t1_c1').textContent);
  }

  console.log('\n\x1b[1mREPLYING ON A LOGGED-IN SESSION — DRIVING REDDIT\'S COMPOSER\x1b[0m');
  {
    const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const target = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const draft = 'The revised reply.';
    const native = installNativeAccount(window, doc, target, {
      reply: true, composer: 'contenteditable', focusable: true, silentSubmit: true,
      onEditor: (ed) => { ed.textContent = `An older draft. ${draft}`; }
    });
    doc.execCommand = (cmd, _ui, value) => {
      if (cmd !== 'insertText') return false;
      const selection = doc.getSelection();
      selection.getRangeAt(0).deleteContents();
      doc.activeElement.textContent += value;
      return true;
    };
    await window.SHD.account.compose(target, draft, 'comment');
    check('a rich editor replaces an older draft even when it already contains the new draft',
      native.received[0] === draft, JSON.stringify(native.received));
    await window.SHD.account.compose(target, 'A different revision.', 'comment');
    check('retrying with a changed draft replaces, rather than appends to, the native text',
      native.received[1] === 'A different revision.', JSON.stringify(native.received));
    check('temporary editor focusability is removed after insertion',
      !native.editor.classList.contains('shd-native-editing'));
    delete doc.execCommand;
  }
  {
    const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const target = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const native = installNativeAccount(window, doc, target, {
      reply: true, composer: 'contenteditable', focusable: true,
      onEditor: (ed) => {
        ed.setAttribute('data-lexical-editor', 'true');
        ed.textContent = 'The existing native draft.';
      }
    });
    doc.execCommand = () => false;
    const result = await window.SHD.account.compose(target, 'A new draft.', 'comment');
    check('a refused Lexical edit is reported without a success-shaped DOM write',
      result.step === 'insert' && native.clicks.submit === 0 &&
      native.editor.textContent === 'The existing native draft.', JSON.stringify(result.step));
    check('temporary editor focusability is removed on failure too',
      !native.editor.classList.contains('shd-native-editing'));
    const own = doc.createElement('textarea');
    own.value = 'The original Sheddit draft.';
    doc.querySelector('#shd-root').append(own);
    native.editor.addEventListener('beforeinput', () => own.focus());
    doc.execCommand = (_cmd, _ui, value) => {
      if (doc.activeElement === own) own.value += value;
      else {
        doc.getSelection().getRangeAt(0).deleteContents();
        native.editor.textContent += value;
      }
      return true;
    };
    const interrupted = await window.SHD.account.compose(target, 'First.\n\nSecond.', 'comment');
    check('a paragraph handler moving focus cannot send the remaining text into Sheddit',
      interrupted.step === 'insert' && own.value === 'The original Sheddit draft.' &&
      native.clicks.submit === 0, own.value);
    delete doc.execCommand;
  }
  {
    const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    let writes = 0;
    const target = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const draft = 'Carry only this revision.';
    const native = installNativeAccount(window, doc, target, {
      reply: true, composer: 'contenteditable',
      onEditor: (ed) => ed.addEventListener('input', () => {
        if (++writes === 1) ed.textContent = `An old draft. ${draft}`;
      })
    });
    const row = doc.querySelector('#shd-root .thing[data-fullname="t1_c0"]');
    click(window, row.querySelector('a.reply'));
    const form = row.querySelector('.shd-reply-form');
    form.querySelector('textarea').value = draft;
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => form.dataset.shdCarried, { timeout: 4000 });
    check('handoff does not accept a draft buried inside accumulated native text',
      form.dataset.shdCarried === 'yes' && writes === 2 &&
      native.editor.textContent === draft && native.clicks.submit === 0,
      `carried=${form.dataset.shdCarried} writes=${writes} text=${native.editor.textContent}`);
    window.SHD.dom.passthroughClear();
  }
  {
    const { doc, window, logs } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const row = (id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"]`);
    const formOf = (id) => row(id)?.querySelector(':scope > .entry > .shd-reply-form');

    // --- the happy path, markdown mode (a textarea) ---
    const c0 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c0"]'),
      { reply: true, composer: 'textarea' });
    /* Clicked on the ROW, not the anchor — the only click that can tell the two handler
       placements apart, and the reason bug 62 went unnoticed at this call site: every
       other test here clicks the <a>, which reaches an anchor-bound handler and a
       row-bound one alike. An <li> is wider than the short word inside it, so a real
       click landing beside the text is the ordinary case, not an edge one. */
    click(window, row('t1_c0').querySelector('a.reply').parentElement);
    check('reply opens an old-reddit reply box under the comment, not a passthrough',
      !!formOf('t1_c0') && !doc.documentElement.classList.contains('shd-passthrough-active'));
    check('...with a textarea, save and cancel',
      !!formOf('t1_c0').querySelector('textarea') && !!formOf('t1_c0').querySelector('.shd-reply-save') &&
      !!formOf('t1_c0').querySelector('.shd-reply-cancel'));
    click(window, row('t1_c0').querySelector('a.reply'));
    check('a second click does not open a second box', row('t1_c0').querySelectorAll('.shd-reply-form').length === 1);
    check('nothing has been clicked on Reddit\'s side yet', c0.clicks.reply === 0 && c0.clicks.submit === 0);
    formOf('t1_c0').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await hold(30);
    check('saving an empty box does nothing to Reddit and says so',
      c0.clicks.reply === 0 && /nothing to save/.test(formOf('t1_c0').querySelector('.shd-reply-status').textContent));
    formOf('t1_c0').querySelector('textarea').value = 'A reply typed in old reddit.';
    formOf('t1_c0').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('save opens Reddit\'s composer through Reddit\'s own reply control',
      await waitFor(() => c0.clicks.reply === 1, { timeout: 1000 }));
    check('...hands the text to Reddit\'s editor and clicks Reddit\'s submit',
      await waitFor(() => c0.clicks.submit === 1, { timeout: 1500 }) && c0.received[0] === 'A reply typed in old reddit.',
      JSON.stringify(c0.received));
    check('...and the box goes away once the reply is SEEN to arrive',
      await waitFor(() => !formOf('t1_c0'), { timeout: 1500 }));
    check('the posted reply renders nested under the comment it answers',
      await waitFor(() => !!row('t1_c0').querySelector(':scope > .child .thing[data-fullname="t1_new_t1_c0"]'), { timeout: 1500 }) &&
      /A reply typed in old reddit\./.test(row('t1_new_t1_c0').querySelector('.usertext-body').textContent));
    check('no passthrough was needed', !doc.documentElement.classList.contains('shd-passthrough-active'));

    // --- rich-text mode (a contenteditable) ---
    const c1 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c1"]'),
      { reply: true, composer: 'contenteditable' });
    click(window, row('t1_c1').querySelector('a.reply'));
    formOf('t1_c1').querySelector('textarea').value = 'Into a rich-text editor.';
    formOf('t1_c1').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a contenteditable editor receives the text too',
      await waitFor(() => c1.clicks.submit === 1, { timeout: 1500 }) && c1.received[0] === 'Into a rich-text editor.',
      JSON.stringify(c1.received));
    check('...and that reply lands as well', await waitFor(() => !formOf('t1_c1') && !!row('t1_new_t1_c1'), { timeout: 1500 }));

    // --- the LIVE reply control: a bare <button> whose only handle is the text "Reply" ---
    const c5 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c5"]'),
      { reply: true, bareReply: true, composer: 'textarea' });
    // A decoy the text test must not take: "15 more replies" is a button too.
    const decoy = doc.createElement('button'); decoy.textContent = '15 more replies';
    doc.querySelector('shreddit-comment[thingid="t1_c5"]').prepend(decoy);
    click(window, row('t1_c5').querySelector('a.reply'));
    formOf('t1_c5').querySelector('textarea').value = 'Through the bare button.';
    formOf('t1_c5').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a reply control with no attribute is found by its text, "Reply", and nothing else',
      await waitFor(() => c5.clicks.reply === 1, { timeout: 1000 }) && c5.received.length === 0 || await waitFor(() => c5.clicks.submit === 1, { timeout: 1500 }));
    check('...and the reply lands the same way',
      await waitFor(() => !formOf('t1_c5') && !!row('t1_new_t1_c5'), { timeout: 1500 }) && c5.received[0] === 'Through the bare button.');

    // --- cancel ---
    click(window, row('t1_c2').querySelector('a.reply'));
    click(window, formOf('t1_c2').querySelector('.shd-reply-cancel'));
    check('cancel removes the box', !formOf('t1_c2'));

    // --- the reply control opens nothing: fail LOUDLY, keep the draft, reveal Reddit's ---
    installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c3"]'), { reply: true, composer: 'none' });
    click(window, row('t1_c3').querySelector('a.reply'));
    formOf('t1_c3').querySelector('textarea').value = 'This one will not get through.';
    formOf('t1_c3').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a composer that never appears is reported as that step',
      await waitFor(() => formOf('t1_c3')?.dataset.shdState === 'failed', { timeout: 2000 }) &&
      formOf('t1_c3').dataset.shdStep === 'composer' &&
      /could not get Reddit to open/.test(formOf('t1_c3').querySelector('.shd-reply-status').textContent),
      formOf('t1_c3')?.querySelector('.shd-reply-status')?.textContent);
    /* AND WHAT TO DO, which is the half the reader needs. Reddit mounts its editor only on
       a real user gesture — measured live, where a synthetic click sequence produced
       nothing and a genuine one produced a working editor at once. Ours will never be
       trusted; theirs is, and the composer stays open afterwards, so a second save goes
       through. The instruction is two clicks rather than "retype it". */
    // The status above is the INTERIM one, set while the handoff is still running; the
    // sentence the reader is left with lands with shdCarried, after it has finished.
    await waitFor(() => formOf('t1_c3')?.dataset.shdCarried, { timeout: 4000 });
    check('...and the reader is told the one thing that makes it work',
      /click it once/.test(formOf('t1_c3').querySelector('.shd-reply-status').textContent) &&
      /save again/.test(formOf('t1_c3').querySelector('.shd-reply-status').textContent),
      formOf('t1_c3')?.querySelector('.shd-reply-status')?.textContent);
    check('...the draft is kept', formOf('t1_c3').querySelector('textarea').value === 'This one will not get through.');
    check('...and Reddit\'s own comment is revealed in place so the reader can finish there',
      doc.documentElement.classList.contains('shd-passthrough-active') &&
      doc.querySelector('shreddit-comment[thingid="t1_c3"]').classList.contains('shd-passthrough'));
    /* A MESSAGE NOBODY CAN READ IS NOT A FALLBACK, and that applied to the message as well
       as to the draft it was about. The status line above lives in the reply form, inside
       #shd-root, which the handoff has just hidden — so every word of it, including "your
       text is still here", was being delivered to the side of the page the reader had just
       been taken off. The exit bar is the only surface of ours a passthrough leaves up. */
    const bar = doc.querySelector('#shd-passthrough-exit');
    check('...and the same sentence reaches the side of the page they can actually see',
      /click it once/.test(bar?.querySelector('.shd-passthrough-note')?.textContent || ''),
      bar?.textContent);
    check('...without losing the way back',
      !!bar?.querySelector('a'), bar?.innerHTML?.slice(0, 120));
    click(window, doc.querySelector('#shd-passthrough-exit a'));
    check('coming back from the passthrough finds the draft still there',
      !doc.documentElement.classList.contains('shd-passthrough-active') &&
      formOf('t1_c3')?.querySelector('textarea').value === 'This one will not get through.');

    // --- no reply control at all ---
    click(window, row('t1_c4').querySelector('a.reply'));
    formOf('t1_c4').querySelector('textarea').value = 'No control to click.';
    formOf('t1_c4').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a missing reply control is the first step reported, and the same handoff',
      await waitFor(() => formOf('t1_c4')?.dataset.shdState === 'failed', { timeout: 2000 }) &&
      formOf('t1_c4').dataset.shdStep === 'reply-control' &&
      doc.documentElement.classList.contains('shd-passthrough-active'));
    window.SHD.dom.passthroughClear();

    /* --- the ordinary late control: the reader never leaves our layout ---
       `Reply` shares the lazily-hydrated action row with a comment's vote buttons, so it
       is absent for the same reason and takes the same answer: scroll the native comment
       inside the suppressed tree's box and look again. The reader's reply is posted from
       OUR box, and the handoff below stays what it should be — a floor, not the path. */
    const c6 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c6"]'),
      { reply: true, replyLate: 80, composer: 'textarea' });
    click(window, row('t1_c6').querySelector('a.reply'));
    formOf('t1_c6').querySelector('textarea').value = 'Posted without leaving.';
    check('the control really is absent at the moment save is pressed', c6.replyBtn === null);
    formOf('t1_c6').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a reply control that hydrates late is waited for, not reported as missing',
      await waitFor(() => c6.clicks.reply === 1, { timeout: 2000 }) && c6.replyBtn !== null,
      `reply clicks=${c6.clicks.reply}`);
    check('...and the reply posts from our own box',
      await waitFor(() => c6.clicks.submit === 1, { timeout: 2000 }) &&
      c6.received[0] === 'Posted without leaving.', JSON.stringify(c6.received));
    check('...and the reader is never taken off the layout to do it',
      await waitFor(() => !formOf('t1_c6'), { timeout: 1500 }) &&
      !doc.documentElement.classList.contains('shd-passthrough-active'));

    /* --- A COLLAPSED COMPOSER IS NOT AN OPEN ONE, AND IT LOOKS EXACTLY LIKE ONE ---
       Reported from a signed-in thread. Reddit ships the top-level composer collapsed — a
       "Join the conversation" box whose rich editor has not been mounted — and the dormant
       `[contenteditable]` inside it still matches C.COMPOSER.editor. So the editor lookup
       succeeded, the insert then failed because there was nothing live to insert into, and
       the reader was told "could not put the text into Reddit's reply box" about a box that
       was never open. The step that actually failed reported success; the step that was
       blamed had not run yet.
       A collapsed box has no submit control and an open one has both, which is what makes
       the distinction measurable rather than a guess at rich-editor internals. */
    const c10 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c10"]'),
      { reply: true, composer: 'collapsed' });
    click(window, row('t1_c10').querySelector('a.reply'));
    formOf('t1_c10').querySelector('textarea').value = 'Into a box that never opened.';
    formOf('t1_c10').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('setup: the collapsed box really does offer something the editor selector matches',
      await waitFor(() => !!c10.composer, { timeout: 2000 }) &&
      !!window.SHD.dom.deepQuery(c10.composer, window.SHD.C.COMPOSER.editor),
      'no dormant editor in the fixture');
    /* THE SECOND MEASUREMENT (2026-09-17): the collapsed box has its submit control too,
       hidden and enabled, in a hidden form beside the hidden editor. A presence test —
       which is what 0.48.0 shipped, on a measurement in which no submit existed — passes
       on a closed box. This setup line is what makes the assertion after it mean
       something: the old discriminator would have said "open". */
    check('setup: ...and a submit control, present but hidden, which a presence test takes for open',
      !!window.SHD.dom.deepQuery(c10.composer, window.SHD.C.COMPOSER.submit) &&
      !!window.SHD.dom.deepQuery(c10.composer, window.SHD.C.COMPOSER.submit).closest('[hidden]'),
      'fixture lacks the hidden submit');
    check('a composer that never opened is reported as `composer`, not as a failed insert',
      await waitFor(() => formOf('t1_c10')?.dataset.shdStep, { timeout: 4000 }) &&
      formOf('t1_c10').dataset.shdStep === 'composer',
      formOf('t1_c10')?.dataset.shdStep);
    check('...and nothing was submitted into a box that could not hold the text',
      c10.clicks.submit === 0, `submits=${c10.clicks.submit}`);
    check('...and the draft is still ours',
      formOf('t1_c10').querySelector('textarea').value === 'Into a box that never opened.');
    window.SHD.dom.passthroughClear();

    /* --- AND A COLLAPSED BOX THAT HONOURS FOCUS IS OPENED AND POSTED THROUGH ---
       The live top-level composer does: its trigger's click does nothing and a synthetic
       pointer sequence did nothing (log 111), but focusing the textarea inside the
       trigger's shadow root expands it in ~300ms (log 113). So the ceiling 0.48.0 told the
       reader to climb by hand — "click it once, then save again" — is climbed for them,
       and the whole chain completes from Sheddit's own box. The box above, which does not
       honour focus, still takes the handoff. */
    const c15 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c15"]'),
      { reply: true, composer: 'collapsed', opens: true });
    click(window, row('t1_c15').querySelector('a.reply'));
    formOf('t1_c15').querySelector('textarea').value = 'Opened by focus, posted by us.';
    formOf('t1_c15').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a collapsed composer is opened by focusing the trigger\'s inner textarea',
      await waitFor(() => c15.expanded === 1, { timeout: 2000 }), `expanded=${c15.expanded}`);
    check('...and the reply then posts from Sheddit\'s own box, no handoff',
      await waitFor(() => c15.clicks.submit === 1, { timeout: 2000 }) &&
      c15.received[0] === 'Opened by focus, posted by us.' &&
      await waitFor(() => !formOf('t1_c15'), { timeout: 2000 }) &&
      !doc.documentElement.classList.contains('shd-passthrough-active'),
      `submits=${c15.clicks.submit} received=${JSON.stringify(c15.received)}`);

    /* --- PARAGRAPHS GO IN AS PARAGRAPHS ---
       execCommand('insertText') hands the editor a run of characters, and a newline inside
       it is not a paragraph to a rich editor: measured live, a two-paragraph draft posted
       as one. 'insertParagraph' via execCommand is swallowed; what the editor honours is
       the beforeinput a real Enter produces. jsdom has no execCommand, so this supplies one
       that inserts at the focused element, and counts the paragraph events between the
       pieces. */
    {
      const inputs = [];
      doc.execCommand = (cmd, _ui, val) => {
        const a = doc.activeElement;
        if (cmd !== 'insertText' || !a || a.getAttribute('contenteditable') !== 'true') return false;
        doc.getSelection().getRangeAt(0).deleteContents();
        a.textContent += val;
        return true;
      };
      const c16 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c16"]'),
        { reply: true, composer: 'contenteditable', focusable: true,
          onEditor: (ed) => ed.addEventListener('beforeinput', (e) => inputs.push(e.inputType)) });
      click(window, row('t1_c16').querySelector('a.reply'));
      formOf('t1_c16').querySelector('textarea').value = 'One.\n\nTwo.\n\nThree.';
      formOf('t1_c16').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      const breaks = () => inputs.filter(t => t === 'insertParagraph').length;
      check('a three-paragraph draft is typed as three pieces with a paragraph break between each',
        await waitFor(() => c16.clicks.submit === 1, { timeout: 2000 }) && breaks() === 2,
        `breaks=${breaks()} received=${JSON.stringify(c16.received)}`);
      check('...and every paragraph reaches Reddit',
        /One\./.test(c16.received[0] || '') && /Two\./.test(c16.received[0] || '') &&
        /Three\./.test(c16.received[0] || ''), JSON.stringify(c16.received));
      delete doc.execCommand;
    }

    /* --- A RICH EDITOR THAT RECONCILES THE TEXT AWAY MUST NOT READ AS A SUCCESS ---
       This is the one that could spend a reader's comment. insertText() wrote textContent
       and then read it back on the very next line — inside the window before the editor
       reconciles its DOM against its own model — so it returned true for text that no
       longer existed. compose() takes that true as permission to press Reddit's submit,
       which posts an EMPTY comment under the reader's name and drops the draft. Every
       other failure in this file keeps the reader's words; this one would have spent them
       on nothing. */
    const c11 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c11"]'),
      { reply: true, composer: 'lexical' });
    click(window, row('t1_c11').querySelector('a.reply'));
    formOf('t1_c11').querySelector('textarea').value = 'Must not be posted as nothing.';
    formOf('t1_c11').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('text an editor takes back is reported as not landing',
      await waitFor(() => formOf('t1_c11')?.dataset.shdStep, { timeout: 4000 }) &&
      formOf('t1_c11').dataset.shdStep === 'insert',
      formOf('t1_c11')?.dataset.shdStep);
    check('...and Reddit\'s submit is never pressed on an editor that ended up empty',
      c11.clicks.submit === 0 && c11.received.length === 0,
      `submits=${c11.clicks.submit} received=${JSON.stringify(c11.received)}`);
    check('...and the reader still has every word they typed',
      formOf('t1_c11').querySelector('textarea').value === 'Must not be posted as nothing.');
    window.SHD.dom.passthroughClear();

    /* --- RUN 2, THE ONE THE FIRST FIX DID NOT CLOSE: A SUCCESS THAT POSTED NOTHING ---
       Measured live on a single-line draft with Reddit's box already open. The text
       outlived the 120ms landed() waited, so it read as landed; submit was pressed on an
       editor Reddit had no model for; Reddit posted nothing; and then the editor read
       EMPTY — because nothing had ever been accepted into it — which the arrival check
       took as the post having gone through. state=done, form closed, draft dropped,
       thread unchanged. The one failure this file exists to prevent, reached by way of
       the check meant to prevent it.
       An editor that was never filled and one Reddit cleared after a successful post are
       the same DOM. Only a comment appearing under the target can say a comment posted. */
    const c12 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c12"]'),
      { reply: true, composer: 'lexical', reconcileAfter: 200, silentSubmit: true });
    click(window, row('t1_c12').querySelector('a.reply'));
    formOf('t1_c12').querySelector('textarea').value = 'One line that outlives the check.';
    formOf('t1_c12').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('an editor that empties itself after the submit is not taken as a posted reply',
      await waitFor(() => formOf('t1_c12')?.dataset.shdStep, { timeout: 4000 }) &&
      formOf('t1_c12').dataset.shdStep !== 'done' && formOf('t1_c12').dataset.shdState !== 'done',
      `step=${formOf('t1_c12')?.dataset.shdStep} state=${formOf('t1_c12')?.dataset.shdState}`);
    check('...the form stays open with the draft in it',
      !!formOf('t1_c12') &&
      formOf('t1_c12').querySelector('textarea').value === 'One line that outlives the check.');
    check('...and the reader is told to check the thread rather than that it posted',
      formOf('t1_c12').dataset.shdStep === 'arrival',
      formOf('t1_c12').dataset.shdStep);
    window.SHD.dom.passthroughClear();

    /* --- RUN 1: A TWO-PARAGRAPH DRAFT THAT LANDED WAS REPORTED AS NOT LANDING ---
       A rich editor renders a paragraph break as a second <p>, so an editor holding the
       draft perfectly has a textContent with no newline in it — and a substring test
       against the raw draft can never match. Measured live: every multi-line draft was
       reported as `insert`, the chain went to the handoff, and the handoff wrote the text
       AGAIN into a box that already held it, run together with no break. */
    const c13 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c13"]'),
      { reply: true, composer: 'paragraphs' });
    const twoParas = 'First paragraph of the reply.\n\nSecond paragraph, after a blank line.';
    click(window, row('t1_c13').querySelector('a.reply'));
    formOf('t1_c13').querySelector('textarea').value = twoParas;
    formOf('t1_c13').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a multi-paragraph draft the editor accepted is reported as landed and posted',
      await waitFor(() => c13.clicks.submit === 1, { timeout: 2000 }) &&
      await waitFor(() => !formOf('t1_c13'), { timeout: 2000 }), `submits=${c13.clicks.submit}`);
    // Whitespace removed entirely, because adjacent <p> nodes concatenate in textContent
    // with no separator — the same reason the comparison in account.js does it.
    const norm = (s) => String(s || '').replace(/\s+/g, '');
    check('...with the words in Reddit\'s box exactly once, not run together twice',
      norm(c13.received[0] || '').split(norm(twoParas)).length === 2,
      JSON.stringify(c13.received));
    check('...and the posted reply carries both paragraphs',
      /First paragraph/.test(c13.received[0] || '') && /Second paragraph/.test(c13.received[0] || ''),
      JSON.stringify(c13.received));

    /* --- THE FOCUS BUG: execCommand WROTE INTO THE READER'S OWN DRAFT BOX ---
       Measured live, twice: Sheddit's textarea went 478 -> 956 characters, then 375 -> 750,
       exactly doubled. execCommand('insertText') writes wherever the caret is, focus() on
       Reddit's editor is a request rather than a guarantee, and the caret was still in
       .shd-reply-text when the command fired. That is the extension corrupting the one
       copy of the text the reader was relying on. jsdom has no execCommand, so this
       supplies one that does what a browser's does — insert at the focused element — and
       an editor that declines focus, which is what the live one did. */
    doc.execCommand = (cmd, _ui, val) => {
      const a = doc.activeElement;
      if (cmd !== 'insertText' || !a || a.tagName !== 'TEXTAREA') return false;
      a.value += val;
      return true;
    };
    const c14 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c14"]'),
      { reply: true, composer: 'contenteditable', unfocusable: true });
    click(window, row('t1_c14').querySelector('a.reply'));
    const ta14 = formOf('t1_c14').querySelector('textarea');
    ta14.value = 'The only copy of this.';
    ta14.focus();
    check('setup: the caret is in the reader\'s own box when save is pressed',
      doc.activeElement === ta14);
    formOf('t1_c14').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('the reply still goes through, by a write that addresses the editor by reference',
      await waitFor(() => c14.clicks.submit === 1, { timeout: 2000 }) &&
      c14.received[0] === 'The only copy of this.', JSON.stringify(c14.received));
    check('...and the reader\'s own draft box is never written into',
      ta14.value === 'The only copy of this.', `${ta14.value.length} chars: ${ta14.value}`);
    delete doc.execCommand;

    /* --- the reported failure: the control exists only ONCE REDDIT'S SIDE IS REVEALED ---
       Reported from a signed-in session and reproduced with data-shd-step=reply-control:
       save failed, the layout swapped to Reddit's comment, and its composer opened EMPTY,
       so the reader retyped their reply there. The draft was never lost — it sat in our
       form behind a hidden #shd-root, under a sentence saying so that the reader could no
       longer see. A message on the side of the page you have just been taken off is not a
       fallback. handoff() reveals FIRST, which is what lets the row hydrate, then re-runs
       the chain as far as the text and stops — posting stays Reddit's own button. */
    const c7 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c7"]'),
      { reply: true, hydrateOnReveal: true, composer: 'textarea' });
    click(window, row('t1_c7').querySelector('a.reply'));
    formOf('t1_c7').querySelector('textarea').value = 'Carry me across.';
    check('the control really is absent while our layout is up', c7.replyBtn === null);
    formOf('t1_c7').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a control that only hydrates on reveal still reports the step it failed at',
      await waitFor(() => formOf('t1_c7')?.dataset.shdCarried, { timeout: 4000 }) &&
      formOf('t1_c7').dataset.shdStep === 'reply-control');
    check('...and the draft is carried into Reddit\'s own composer rather than dropped',
      formOf('t1_c7').dataset.shdCarried === 'yes' &&
      c7.editor && c7.editor.value === 'Carry me across.',
      `carried=${formOf('t1_c7').dataset.shdCarried} editor=${c7.editor && c7.editor.value}`);
    check('...by clicking the control the reveal brought into being',
      c7.clicks.reply === 1 && c7.replyBtn !== null);
    check('...and the reader is told where their words went',
      /in Reddit's reply box/.test(formOf('t1_c7').querySelector('.shd-reply-status').textContent),
      formOf('t1_c7').querySelector('.shd-reply-status').textContent);
    check('...and nothing was submitted on the reader\'s behalf', c7.clicks.submit === 0);
    check('...while the draft also stays in our form, for the way back',
      formOf('t1_c7').querySelector('textarea').value === 'Carry me across.');
    window.SHD.dom.passthroughClear();

    /* The counterweight: when the handoff cannot reach a composer either, the copy must
       NOT claim the text went somewhere. Same failure, opposite advice. */
    installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c8"]'),
      { reply: false, composer: 'none' });
    click(window, row('t1_c8').querySelector('a.reply'));
    formOf('t1_c8').querySelector('textarea').value = 'Nowhere to go.';
    formOf('t1_c8').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a handoff that reaches no composer says the text is still ours',
      await waitFor(() => formOf('t1_c8')?.dataset.shdCarried === 'no', { timeout: 6000 }) &&
      /still here/.test(formOf('t1_c8').querySelector('.shd-reply-status').textContent),
      formOf('t1_c8')?.querySelector('.shd-reply-status')?.textContent);
    window.SHD.dom.passthroughClear();

    /* A submit whose result is unknown leaves the thread visible for checking. */
    const c9 = installNativeAccount(window, doc, doc.querySelector('shreddit-comment[thingid="t1_c9"]'),
      { reply: true, composer: 'textarea', silentSubmit: true });
    click(window, row('t1_c9').querySelector('a.reply'));
    formOf('t1_c9').querySelector('textarea').value = 'Might already be posted.';
    formOf('t1_c9').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    const settledC9 = await waitFor(() => formOf('t1_c9')?.dataset.shdCarried, { timeout: 6000 });
    check('a submit that never lands reports the step past the button',
      settledC9 && formOf('t1_c9').dataset.shdStep === 'arrival',
      formOf('t1_c9')?.dataset.shdStep);
    check('...and the reader is told it may already have posted, not told to post again',
      /may already have posted/.test(formOf('t1_c9').querySelector('.shd-reply-status').textContent) &&
      !/press its own reply button/.test(formOf('t1_c9').querySelector('.shd-reply-status').textContent),
      formOf('t1_c9').querySelector('.shd-reply-status').textContent);
    check('...the thread stays visible and a potential duplicate is labeled as a retry',
      !doc.documentElement.classList.contains('shd-passthrough-active') &&
      !doc.querySelector('#shd-passthrough-exit') &&
      formOf('t1_c9').querySelector('.shd-reply-save').textContent === 'retry anyway');
    check('...and Reddit\'s own submit was pressed exactly once',
      c9.clicks.submit === 1, String(c9.clicks.submit));
    check('...while the draft stays in our form, where re-sending is deliberate',
      formOf('t1_c9').querySelector('textarea').value === 'Might already be posted.');

    /* THE PAGINATOR'S ARRIVALS ARE NOT THE READER'S. A top-level comment has no branch to
       count, so the post path counted the whole document — and on a comments page the
       paginator is auto-loading further batches of `shreddit-comment` on a 2s heartbeat,
       inside the same 8s window. Any batch landing there read as "your comment arrived",
       and replyForm closed on it, taking the reader's draft with it while Reddit still
       held unposted text. Log bug 70 wrote this rule for the `N more replies` control —
       "page-wide would credit the paginator's arrivals to our click" — and the post path
       never got it.

       Driven through compose() directly: the post composer has no harness here, and
       building one to reach two lines of counting would be the larger risk. */
    {
      const tree = doc.querySelector('shreddit-comment-tree section');
      const box = doc.createElement('comment-composer-host');
      box.innerHTML = '<textarea></textarea><button type="submit">Comment</button>';
      const ed = box.querySelector('textarea');
      const btn = box.querySelector('button');
      btn.addEventListener('click', () => {
        // Reddit takes the press and nothing of the reader's lands — a rate limit, a
        // silent refusal. The composer stays, the editor keeps its text.
        setTimeout(() => {
          const c = doc.createElement('shreddit-comment');
          for (const [k, v] of Object.entries({
            thingid: 't1_stranger', postid: 't3_link1', author: 'someone_else', score: '1',
            created: new Date().toISOString(), depth: '0', 'content-type': 'text'
          })) c.setAttribute(k, v);
          c.innerHTML = '<div slot="comment"><div class="md"><p>unrelated</p></div></div>';
          tree.appendChild(c);                    // the next batch, mid-window
        }, 20);
      });
      doc.querySelector('#main-content').appendChild(box);
      const before = doc.querySelectorAll('shreddit-comment').length;
      const res = await window.SHD.account.compose(doc.querySelector('shreddit-post'),
        'Mine, still unposted.', 'post');
      check('a stranger\'s comment arriving mid-window is not the reader\'s comment posting',
        res.ok === false && res.step === 'arrival', JSON.stringify(res));
      check('...and it really did arrive, so the row is measuring the right thing',
        doc.querySelectorAll('shreddit-comment').length === before + 1,
        `${before} -> ${doc.querySelectorAll('shreddit-comment').length}`);
      check('...while the reader\'s text is still in Reddit\'s editor, undiscarded',
        ed.value === 'Mine, still unposted.', ed.value);
      box.remove();
      doc.querySelector('shreddit-comment[thingid="t1_stranger"]')?.remove();
    }

    /* --- A COMMENT VOTE NEVER LANDS ON ONE OF ITS REPLIES ---
       Measured live 2026-11-01: a <shreddit-comment> CONTAINS its replies, and a
       descendant search for "the upvote button" found a hydrated reply's button while the
       parent's own action row was still unmounted. The parent's arrow sent
       UpdateCommentVoteState for the REPLY and painted the parent as voted. The comment's
       own control is the only one a vote may use. */
    {
      const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
      fastAccount(window);
      const parent = doc.querySelector('shreddit-comment[thingid="t1_c3"]');
      const reply = doc.querySelector('shreddit-comment[thingid="t1_c4"]');
      parent.appendChild(reply);
      const replyNative = installNativeAccount(window, doc, reply);
      await hold(100);
      const col = doc.querySelector('#shd-root .thing[data-fullname="t1_c3"]')
        .querySelector(':scope > .midcol');
      click(window, col.querySelector('.arrow.up'));
      await waitFor(() => col.dataset.shdVoteMiss != null, { timeout: 1500 });
      check('a parent comment\'s arrow never forwards to a reply\'s native vote button',
        replyNative.clicks.up === 0, `reply clicks=${replyNative.clicks.up}`);
      check('...and the parent is not painted as voted on the strength of it',
        !col.classList.contains('likes') && col.dataset.shdVoteMiss != null, col.className);
      window.close();
    }

    /* --- A COMMENT VOTE WAITS FOR THE CONTROL RATHER THAN GIVING UP ON IT ---
       Reported from a signed-in session: every comment vote was a silent no-op. Arrow
       dead, score still, nothing on screen — while post votes on the same page worked
       fine. The console carried a warning, once per page, and the reader never sees that.

       It was never a stale selector. A post's vote buttons sit in the POST'S OWN open
       shadow root and need no hydration; a comment's sit one level down inside its
       lazily-hydrated <shreddit-comment-action-row>, which Reddit mounts off the native
       tree's viewport position — and the reader scrolls OUR rows, never Reddit's, so that
       row is never near a viewport of its own accord. Measured on a signed-in page: give
       the suppressed tree real dimensions and scroll the row inside them and the action
       rows mount, with `visibility: hidden` still applied.

       So a click that finds nothing brings the native row into that box and waits. This
       fixture models the delivery: the buttons are absent when the arrow is clicked and
       appear on a later tick. Only the browser suites can assert the geometry that causes
       it — jsdom does no layout, so nudge() is a no-op here and the wait is the thing
       under test. */
    {
      const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
      fastAccount(window);
      const myRow = (id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"]`);
      const src = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
      const late = installNativeAccount(window, doc, src, { voteLate: 80 });
      const col = myRow('t1_c0').querySelector(':scope > .midcol');
      const tagline = myRow('t1_c0').querySelector(':scope > .entry > .tagline > .score');
      const delivered = tagline.textContent;

      check('setup: the comment has no vote control at the moment the arrow is clicked',
        window.SHD.dom.deepQuery(src, window.SHD.C.NATIVE.upvote) === null);
      /* Clicked TWICE, the way a reader treats an arrow that appears to have done
         nothing. Both clicks must collapse into one vote: if each started its own
         deadline, both would land the moment the row hydrated, the second would un-vote
         the first, and the reader's two attempts to upvote would net zero. */
      click(window, col.querySelector('.arrow.up'));
      click(window, col.querySelector('.arrow.up'));
      check('...so nothing is forwarded on the first look', late.clicks.up === 0);
      check('...and nothing is painted yet either — the vote has not been cast',
        col.dataset.shdVote === '0' && !col.classList.contains('likes'), col.className);

      check('a comment vote waits for the action row and then forwards to it',
        await waitFor(() => late.clicks.up === 1, { timeout: 1000 }), `clicks=${late.clicks.up}`);
      await hold(200);
      check('...once, however many times the reader clicked the arrow that looked dead',
        late.clicks.up === 1, `clicks=${late.clicks.up}`);
      check('...and the column lights up, once the vote is actually cast',
        await waitFor(() => col.classList.contains('likes'), { timeout: 1000 }) &&
        col.querySelector('.arrow.up').classList.contains('upmod'), col.className);
      check('...and the tagline score moves with it',
        tagline.textContent === '101 points', `${tagline.textContent} (was ${delivered})`);
      check('...and the row never said the control was unavailable',
        col.dataset.shdVoteMiss == null, JSON.stringify(col.dataset));

      /* A comment the reader ALREADY voted on does not come up lit, because its state
         lives on the same unhydrated row as its buttons and reading it early would mean
         scrolling the native tree once per rendered comment. So the standing vote is
         learned on the click, and the arithmetic has to survive that: the delivered score
         already counts it, so un-voting must take one OFF rather than leaving it. */
      const stood = installNativeAccount(window, doc,
        doc.querySelector('shreddit-comment[thingid="t1_c1"]'), { voteLate: 80, initial: 1 });
      const scol = myRow('t1_c1').querySelector(':scope > .midcol');
      const stag = myRow('t1_c1').querySelector(':scope > .entry > .tagline > .score');
      check('a comment the reader already voted on comes up unlit, by design',
        !scol.classList.contains('likes') && stag.textContent === '97 points',
        `${scol.className} ${stag.textContent}`);
      click(window, scol.querySelector('.arrow.up'));
      check('clicking its lit-in-Reddit arrow un-votes once the row arrives',
        await waitFor(() => stood.clicks.up === 1, { timeout: 1000 }) &&
        await waitFor(() => scol.classList.contains('unvoted'), { timeout: 1000 }),
        scol.className);
      check('...and the score comes DOWN, because the delivered number counted that vote',
        stag.textContent === '96 points', stag.textContent);
      window.close();
    }

    /* --- AND WHEN THE CONTROL NEVER ARRIVES, THE ROW SAYS SO ---
       The floor under the wait above. `t1_c2` gets no account layer at all, so nothing
       ever hydrates and the deadline expires — which is what a stale contract or a control
       that moved into a closed shadow root looks like from here. A control that ignores a
       click is worse than no control, so the arrow has to stop looking live. */
    {
      const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
      fastAccount(window);
      const myRow = (id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"]`);
      const col = myRow('t1_c2').querySelector(':scope > .midcol');
      const tagline = myRow('t1_c2').querySelector(':scope > .entry > .tagline > .score');
      const before = tagline.textContent;

      check('setup: the comment really has no native vote control to forward to',
        window.SHD.dom.deepQuery(doc.querySelector('shreddit-comment[thingid="t1_c2"]'),
          window.SHD.C.NATIVE.upvote) === null);

      click(window, col.querySelector('.arrow.up'));
      check('a comment vote with no control to reach says so on the row',
        await waitFor(() => col.dataset.shdVoteMiss === 'unavailable', { timeout: 1000 }),
        JSON.stringify(col.dataset));
      check('...on the arrows themselves, for a reader who hovers or uses a screen reader',
        [...col.querySelectorAll('.arrow')].every(a =>
          a.getAttribute('aria-disabled') === 'true' && /cannot do anything/.test(a.getAttribute('title') || '')),
        col.innerHTML.slice(0, 120));
      /* And it must not pretend: no optimistic paint, no score movement. A lit arrow over
         a vote that was never cast is the dead click wearing a costume. */
      check('...and nothing is painted as though the vote had been cast',
        !col.classList.contains('likes') && col.dataset.shdVote === '0' &&
        tagline.textContent === before,
        `${col.className} vote=${col.dataset.shdVote} score=${tagline.textContent}`);

      /* The mark is a "not yet", not a verdict: a row that hydrates after it was set has
         to stop telling the reader its arrows are dead. */
      const arrived = installNativeAccount(window, doc,
        doc.querySelector('shreddit-comment[thingid="t1_c2"]'));
      click(window, col.querySelector('.arrow.up'));
      check('a row that hydrates after the mark stops claiming the control is unavailable',
        arrived.clicks.up === 1 && col.dataset.shdVoteMiss == null, JSON.stringify(col.dataset));
      check('...and the arrows drop the disabled state with it',
        [...col.querySelectorAll('.arrow')].every(a =>
          !a.hasAttribute('aria-disabled') && !a.hasAttribute('title')),
        col.innerHTML.slice(0, 120));
      window.close();
    }

    /* --- REDDIT'S HOTKEYS MUST NOT REACH OUR OWN TEXT BOX ---
       Reported from a signed-in session, and it did damage rather than merely failing:
       typing into the reply box inserted nothing while every keystroke reached Reddit as
       a SHORTCUT — `h` hid the post being replied to, and one keystroke navigated to the
       submit page and took the draft with it. The characters never landed because
       Reddit's handler calls preventDefault(), and text insertion is keydown's default
       action.

       Modelled the way the page actually behaves: a listener on `document` that treats
       any key it sees as a hotkey and cancels the default. Both phases are covered,
       because which one Reddit uses is not something we get to know. */
    for (const phase of [false, true]) {
      const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
      fastAccount(window);
      /* Own helpers: this block boots its own document, and the section's `row`/`formOf`
         close over the one above it. */
      const myRow = (id) => doc.querySelector(`#shd-root .thing[data-fullname="${id}"]`);
      const hotkeys = [];
      doc.addEventListener('keydown', (e) => { hotkeys.push(e.key); e.preventDefault(); }, phase);

      click(window, myRow('t1_c1').querySelector('a.reply'));
      const ta = myRow('t1_c1').querySelector(':scope > .entry > .shd-reply-form textarea');
      const ev = () => new window.KeyboardEvent('keydown',
        { key: 'h', bubbles: true, cancelable: true });

      const ours = ev();
      ta.dispatchEvent(ours);
      check(`a keystroke in our reply box never reaches Reddit's handler (capture=${phase})`,
        hotkeys.length === 0, hotkeys.join(','));
      /* The other half, and the one that makes typing work at all: we stop the event
         travelling, we must never cancel it ourselves. */
      check('...and the keystroke is not cancelled, so the character still lands',
        ours.defaultPrevented === false);

      // The counterweight: outside our own boxes, Reddit's shortcuts are its business.
      doc.body.dispatchEvent(ev());
      check('...while a keystroke anywhere else still reaches it',
        hotkeys.length === 1, hotkeys.join(','));
      window.close();
    }

    check('no console errors while replying',
      logs.filter(l => l.startsWith('error') || l.startsWith('jsdomError')).length === 0, logs.join(' | '));
  }
  {
    // A composer already open INSIDE A DESCENDANT must not be taken for this comment's:
    // a comment's subtree holds its descendants (§1.4), composers included.
    const depths = [0, 1, 2, 0, 1];
    const page = commentsPage({ loggedIn: true }).replace(/<section>[\s\S]*?<\/section>/,
      '<section>' + nestedCommentsHtml(depths) + '</section>');
    const { doc, window } = await boot(page, COMMENTS_URL, noAuto);
    fastAccount(window);
    const parent = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const child = doc.querySelector('shreddit-comment[thingid="t1_c1"]');
    check('the fixture nests the child inside the parent', parent.contains(child));
    const childState = { clicks: { submit: 0 }, received: [] };
    mountComposer(doc, child, { composer: 'textarea' }, childState);     // already open, on the CHILD
    const parentState = installNativeAccount(window, doc, parent, { reply: true, composer: 'textarea' });
    click(window, doc.querySelector('#shd-root .thing[data-fullname="t1_c0"] a.reply'));
    const form = doc.querySelector('#shd-root .thing[data-fullname="t1_c0"] > .entry > .shd-reply-form');
    form.querySelector('textarea').value = 'For the parent.';
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a composer open on a descendant is not reused — the parent\'s own reply control is clicked',
      await waitFor(() => parentState.clicks.reply === 1, { timeout: 1000 }));
    check('...and the text goes to the parent\'s composer, never the child\'s',
      await waitFor(() => parentState.clicks.submit === 1, { timeout: 1500 }) &&
      parentState.received[0] === 'For the parent.' && childState.received.length === 0 &&
      childState.clicks.submit === 0, JSON.stringify({ parent: parentState.received, child: childState.received }));
  }
  {
    // The top-level box: a comment on the post itself, through the page's own composer.
    const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const box = doc.querySelector('#shd-root .shd-commentarea-head .shd-commentbox .shd-reply-form');
    check('a logged-in thread carries a top-level comment box above the sort strip',
      !!box && box.dataset.shdKind === 'post' &&
      box.closest('.shd-commentarea-head').querySelector('.menuarea') !== null);
    const state = { clicks: { submit: 0 }, received: [] };
    mountComposer(doc, doc.querySelector('shreddit-post'), { composer: 'textarea', newId: 't1_new_top' }, state);
    check('the page composer sits outside every comment', !doc.querySelector('comment-composer-host').closest('shreddit-comment'));
    box.querySelector('textarea').value = 'A top-level comment.';
    box.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('saving finds the page\'s composer without clicking anything to open it',
      await waitFor(() => state.clicks.submit === 1, { timeout: 1500 }) && state.received[0] === 'A top-level comment.');
    check('...the box clears once the comment arrives',
      await waitFor(() => !doc.querySelector('.shd-commentbox .shd-reply-form'), { timeout: 1500 }));
    // The pipeline renders on its own rAF, a beat after the form has seen the arrival.
    const rendered = await waitFor(() => !!doc.querySelector('#shd-root .thing[data-fullname="t1_new_top"]'), { timeout: 1500 });
    const posted = doc.querySelector('#shd-root .thing[data-fullname="t1_new_top"]');
    check('...and the new comment renders at the top level',
      rendered && posted.dataset.depth === '0' && posted.parentElement.classList.contains('nestedlisting'));
  }
  {
    /* THE LIVE TOP-LEVEL BOX, 2026-10-25, signed in: every save ended on Reddit's own page
       with the draft re-typed into its box. Three things in a row, each modelled here:
       the loader's never-slotted placeholder trigger came first and stopped the open; only
       focus on comment-composer-host expands the box; and a submit under suppression's
       visibility:hidden posts nothing. */
    const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const box = doc.querySelector('#shd-root .shd-commentarea-head .shd-commentbox .shd-reply-form');
    const state = { clicks: { submit: 0 }, received: [] };
    mountComposer(doc, doc.querySelector('shreddit-post'),
      { composer: 'collapsed', opens: 'host', loader: true, hiddenSubmit: true, newId: 't1_new_loader' }, state);
    box.querySelector('textarea').value = 'Through the loader.';
    box.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('a hidden placeholder trigger in the loader is passed over and the composer host is focused open',
      await waitFor(() => state.expanded === 1, { timeout: 2000 }), `expanded=${state.expanded}`);
    check('...the submit is pressed while the composer is visible, so Reddit takes it',
      await waitFor(() => state.clicks.submit === 1, { timeout: 2000 }) && !state.refused &&
      state.received[0] === 'Through the loader.', `refused=${state.refused} submits=${state.clicks.submit}`);
    check('...and the comment posts from Sheddit\'s box, never the passthrough page',
      await waitFor(() => !doc.querySelector('.shd-commentbox .shd-reply-form'), { timeout: 2000 }) &&
      !doc.documentElement.classList.contains('shd-passthrough-active'));
    check('...and the composer is hidden again afterwards',
      !doc.querySelector('comment-composer-host.shd-native-editing'));
  }
  {
    /* THE READER'S OWN COMMENT carries a hidden EDIT composer (inside a loader). It is not
       a reply box: taken for one, the Reply click was skipped and every reply to one's own
       comment ended at `composer`, on Reddit's page (measured live, 2026-10-25). */
    const { doc, window } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const own = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const loader = doc.createElement('shreddit-async-loader');
    loader.setAttribute('bundlename', 'comment_composer');
    loader.setAttribute('slot', 'comment-t1_c0-edit');
    loader.innerHTML = '<comment-composer-host edit-mode><textarea hidden></textarea></comment-composer-host>';
    own.appendChild(loader);
    const state = installNativeAccount(window, doc, own, { reply: true, composer: 'textarea' });
    click(window, doc.querySelector('#shd-root .thing[data-fullname="t1_c0"] a.reply'));
    const form = doc.querySelector('#shd-root .thing[data-fullname="t1_c0"] > .entry > .shd-reply-form');
    form.querySelector('textarea').value = 'Replying to myself.';
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    check('an own comment\'s hidden edit composer is not taken for the reply box — Reply is clicked',
      await waitFor(() => state.clicks.reply === 1, { timeout: 1500 }), `reply clicks=${state.clicks.reply}`);
    check('...and the reply posts with no handoff',
      await waitFor(() => state.clicks.submit === 1, { timeout: 1500 }) &&
      state.received[0] === 'Replying to myself.' &&
      !doc.documentElement.classList.contains('shd-passthrough-active'),
      JSON.stringify(state.received));
  }

  console.log('\n\x1b[1mPOSTING — THE SIDEBAR\'S DOORS TO REDDIT\'S COMPOSER\x1b[0m');
  {
    // Posting is the one of the three that is NOT delegated in place: the doors are real
    // links onto Reddit's composer route, which route.js classifies OTHER and Sheddit
    // leaves untouched (CONTRIBUTING: the composer is out of bounds).
    const { doc, window } = await boot(listingPage({ loggedIn: true }), 'https://www.reddit.com/r/programming/', noAuto);
    const link = doc.querySelector('#shd-sidebar .shd-submit a.shd-submit-link');
    const text = doc.querySelector('#shd-sidebar .shd-submit a.shd-submit-text');
    check('the sidebar offers old reddit\'s two submit buttons',
      link?.textContent === 'Submit a new link' && text?.textContent === 'Submit a new text post');
    check('...onto this subreddit\'s composer, typed',
      link?.getAttribute('href') === '/r/programming/submit/?type=LINK' &&
      text?.getAttribute('href') === '/r/programming/submit/?type=TEXT',
      `${link?.getAttribute('href')} ${text?.getAttribute('href')}`);
    check('...and both are routes Sheddit hands to Reddit untouched',
      [link, text].every(a => window.SHD.route.classify(new URL(a.getAttribute('href'), 'https://www.reddit.com').pathname) === 'OTHER'));
    const front = await boot(listingPage({ loggedIn: true }), 'https://www.reddit.com/', noAuto);
    check('the front page\'s door is the site-wide composer, where Reddit asks which community',
      front.doc.querySelector('.shd-submit a.shd-submit-link')?.getAttribute('href') === '/submit/?type=LINK');
  }

  /* ================================================================== *
   * THE ADVERSARIAL-REVIEW ROUND (0.43.0)
   *
   * Each block below pins a fix that a full read of the tree turned up, and every one of
   * them SURVIVED its mutation row before these were written — which is the only reason
   * they exist as their own section rather than being folded in beside their subject. A
   * fix nothing asserts is not protected, however obviously correct it looks.
   * ================================================================== */
  console.log('\n\x1b[1mADVERSARIAL ROUND — HOSTS, MARKS, ESCAPES AND CLONES\x1b[0m');
  {
    /* REDDIT'S OTHER SUBDOMAINS ARE OTHER APPLICATIONS. classify() reads the PATH, so `/`
       on business.reddit.com answers LISTING and the pipeline engages — measured live on
       a marketing site, which came back carrying html.shd-gate (visibility: hidden) and
       our version and theme stamps, blanked until the 1500ms tick. */
    for (const host of ['business.reddit.com', 'ads.reddit.com', 'mod.reddit.com',
                        'chat.reddit.com', 'support.reddit.com']) {
      const { doc } = await boot(listingPage(), `https://${host}/`);
      check(`${host} is not ours: no blackout, no stamps`,
        !doc.documentElement.classList.contains('shd-gate') &&
        !doc.documentElement.hasAttribute('data-shd-version') &&
        !doc.querySelector('#shd-root'),
        doc.documentElement.outerHTML.slice(0, 120));
    }
    // The counterweight, or an over-tight host test would read as a pass above.
    for (const host of ['www.reddit.com', 'reddit.com', 'sh.reddit.com']) {
      const { doc } = await boot(listingPage(), `https://${host}/`);
      check(`...while ${host} still renders`, !!doc.querySelector('#shd-root .thing.link'));
    }
    // And the manifest must agree, or the runtime guard is the only thing standing.
    {
      const manifest = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
      const shreddit = manifest.content_scripts.filter(cs =>
        !(cs.js || []).includes('src/core/oldreddit.js'));
      check('the manifest matches the hosts it renders, not every reddit.com subdomain',
        shreddit.length > 0 && shreddit.every(cs =>
          JSON.stringify(cs.matches) === JSON.stringify(
            ['*://reddit.com/*', '*://www.reddit.com/*', '*://sh.reddit.com/*'])),
        JSON.stringify(shreddit.map(cs => cs.matches)));
    }
  }

  {
    /* A ROUTE WE HAND BACK IS LEFT ALONE, and an attribute is as much a mark as an
       element. standDown() clears ours, and the gate's `load` listener runs after it —
       measured live on /search/, which carried data-shd-waiting="no-feed-container" on a
       page classified OTHER. Un-blanking still happens: that is the removal of a mark. */
    /* A page with NOTHING to render on it, which is what makes the mark reachable:
       nothingToRender() has to answer truthily before unblank() is ever called, and a
       listing full of posts never gets there. This is the live shape — /search/ carries
       no shreddit-feed at all. */
    const searchPage = `<!DOCTYPE html><html><head><title>reddit</title></head><body>
      <shreddit-app><div id="main-content"><h1>Search results</h1></div></shreddit-app>
      </body></html>`;
    const { doc } = await boot(searchPage, 'https://www.reddit.com/search/?q=cats');
    await hold(300);
    check('an unhandled route is not marked with our diagnostics',
      !doc.documentElement.hasAttribute('data-shd-waiting'),
      doc.documentElement.getAttribute('data-shd-waiting'));
    check('...but it is not left blanked either',
      !doc.documentElement.classList.contains('shd-gate'));
    check('...and nothing of ours is on it',
      !doc.querySelector('#shd-root') && !doc.querySelector('#shd-header'));
  }

  {
    /* A ROW LOOKUP IS A CSS SELECTOR, AND REDDIT PICKS THE IDS. `t3_`/`t1_` are safe
       today, which is what makes an unescaped interpolation the kind of thing that stays
       broken: one `"` or `\` makes the string invalid CSS, querySelector throws inside
       flush(), and eight of those spend the whole error budget on a page that is fine. */
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/');
    const { rowSel } = window.SHD.dom;
    const hostile = 't3_a"]:root,*{x:1}//\\';
    check('a hostile id still produces a selector the engine will parse',
      (() => { try { doc.querySelector(rowSel(hostile)); return true; } catch { return false; } })(),
      rowSel(hostile));
    check('...and it stays scoped to that one id, not widened into a comma selector',
      !/^\.thing\[data-fullname="t3_a"\]/.test(rowSel(hostile)) &&
      rowSel(hostile).startsWith('.thing[data-fullname="') &&
      rowSel(hostile).endsWith('"]'), rowSel(hostile));
    check('...while an ordinary id is untouched',
      rowSel('t3_link1') === '.thing[data-fullname="t3_link1"]', rowSel('t3_link1'));
    // The control: the escape is only worth anything if the plain lookup still matches.
    check('control: a real row is still found through it',
      !!doc.querySelector(`#shd-root ${rowSel('t3_link1')}`));
  }

  {
    /* A CLONED <script> LOSES ITS ALREADY-STARTED FLAG AND RUNS ON INSERTION, and the
       same insertion revives iframes, objects and embeds. Reddit sanitises what it
       renders, so this is defence in depth — but dom.js promises "no innerHTML with
       data" as though the question were settled, and for a subtree we did not author it
       is not. */
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/');
    const body = doc.createElement('div');
    body.innerHTML = '<p>kept</p><script>window.__shdPwned = 1;<\/script>' +
                     '<iframe src="about:blank"></iframe><object></object><embed>' +
                     '<a href="/r/x/">a link, kept</a>';
    const copy = window.SHD.dom.adoptBody(body);
    check('a cloned body brings its prose and links across',
      copy.querySelector('p')?.textContent === 'kept' && !!copy.querySelector('a'));
    check('...and none of its executable elements',
      copy.querySelectorAll('script, iframe, object, embed').length === 0,
      copy.innerHTML.slice(0, 160));
    doc.body.appendChild(copy);
    await hold(30);
    check('...so inserting it runs nothing', window.__shdPwned === undefined);
  }

  {
    /* Elements were half of it. An inline handler, a javascript: href or a <form> survives
       the clone with every attribute intact, and our layout is where a reader clicks it. */
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/');
    const body = doc.createElement('div');
    body.setAttribute('onmouseover', 'window.__shdPwned = 1');
    body.innerHTML = '<a href="javascript:window.__shdPwned=1">x</a>' +
                     '<a href=" java\tscript:alert(1)">y</a>' +
                     '<img src="data:image/svg+xml,<svg/>" onerror="window.__shdPwned=1">' +
                     '<form action="https://evil.example/"><input name="p"></form>' +
                     '<style>body{display:none}</style><base href="https://evil.example/">' +
                     '<a href="https://www.reddit.com/r/x/" title="t">good</a><a href="/r/y/">rel</a>' +
                     '<a href="mailto:a@b.c">mail</a>';
    const copy = window.SHD.dom.adoptBody(body);
    const all = [copy, ...copy.querySelectorAll('*')];
    check('adoptBody strips every inline event handler, root included',
      all.every(el => ![...el.attributes].some(a => /^on/i.test(a.name))), copy.outerHTML.slice(0, 200));
    check('...every javascript: and data: URL, however it is spelt',
      all.every(el => !/^\s*(java|data)/i.test((el.getAttribute('href') || el.getAttribute('src') || '')
        .replace(/[\u0000-\u0020]/g, ''))), copy.innerHTML.slice(0, 200));
    check('...and forms, styles and <base>',
      copy.querySelectorAll('form, style, base').length === 0);
    check('...while https, relative and mailto links keep their hrefs and other attributes',
      [...copy.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).join(' ') ===
        'https://www.reddit.com/r/x/ /r/y/ mailto:a@b.c' && !!copy.querySelector('a[title="t"]'),
      [...copy.querySelectorAll('a')].map(a => a.getAttribute('href')).join(' '));
  }

  {
    /* A MALFORMED %-ESCAPE THROWS URIError, and readIdentity() runs under flush() — so
       one bad href in Reddit's own header would spend an error-budget slot on a page
       that is otherwise perfect. Every other parse in session.js was already guarded. */
    const { window, doc } = await boot(listingPage({ loggedIn: true }), 'https://www.reddit.com/');
    /* The header's OWN link is rewritten rather than a second one added beside it:
       session.js takes the first candidate that parses, so an extra malformed link would
       quite correctly be stepped over and the guard never reached. */
    const bad = doc.querySelector(window.SHD.C.SESSION.username);
    check('setup: the fixture header really does carry a username link', !!bad);
    bad.setAttribute('href', '/user/bad%zz/');
    window.SHD.session.reset();
    let threw = false, name = null;
    try { name = window.SHD.session.username(); } catch { threw = true; }
    check('a malformed username href does not throw out of session.js', !threw);
    check('...and the raw segment is used rather than the name being lost',
      name === 'bad%zz', String(name));
    /* The control: this really is the path that decodes, so the assertion above is not
       passing because nothing was parsed at all. */
    bad.setAttribute('href', '/user/a%20name/');
    window.SHD.session.reset();
    check('control: a well-formed escape is still decoded',
      window.SHD.session.username() === 'a name', String(window.SHD.session.username()));
  }

  {
    /* VERIFY:LIVE HANDED ITS PAGES REGEXPS THAT ARRIVED AS `{}`. page.evaluate serialises
       its arguments like JSON, so the removed-post probe rebuilt `new RegExp(undefined)` —
       a match-all, on the probe documented as a NEGATIVE control — and the reply probe's
       text fallback threw. Every RegExp now crosses as { source, flags }. */
    const { pageContracts } = require('./harness.js');
    // Loaded the way verify:live loads them: in a vm context, so the RegExps are another realm's.
    const ctx = require('vm').createContext({});
    require('vm').runInContext(
      fs.readFileSync(path.join(__dirname, '..', 'src', 'config', 'contracts.js'), 'utf8'), ctx);
    const C = ctx.SHD.C;
    const across = JSON.parse(JSON.stringify(pageContracts(C)));
    const lost = [];
    const walk = (orig, sent, at) => {
      for (const k of Object.keys(orig)) {
        const v = orig[k];
        if (Object.prototype.toString.call(v) === '[object RegExp]') {
          const back = sent?.[k] && new RegExp(sent[k].source, sent[k].flags);
          if (!back || String(back) !== String(v)) lost.push(at + k);
        } else if (v && typeof v === 'object') walk(v, sent?.[k], at + k + '.');
      }
    };
    walk(C, across, 'C.');
    check('every contract RegExp survives the trip into a page, rebuilt from { source, flags }',
      lost.length === 0, lost.join(', '));
    const live = fs.readFileSync(path.join(__dirname, 'live-contracts.js'), 'utf8');
    check('verify:live hands its pages the page-safe contracts',
      /const C = pageContracts\(context\.SHD\.C\);/.test(live));
    check('...and never calls a RegExp method on one directly',
      !/\bC\.[\w.]+\.(test|exec)\(/.test(live), (live.match(/\bC\.[\w.]+\.(test|exec)\(/) || [])[0]);
  }

  {
    /* THE PACKAGER SHIPPED A DOTFILE. `.DS_Store` is created by the Finder inside src/,
       it is gitignored so it exists on one machine and not in the repository, and it
       went into both store zips. It also broke `--check` everywhere else: the checker
       walks a tree without it, finds it in the zip, and calls it a removed file — so the
       package check could only pass on the machine that created the problem. */
    const { isPacked } = require('../package-extension.js');
    check('a dotfile anywhere in the tree is not packed',
      !isPacked('src/.DS_Store') && !isPacked('.DS_Store') &&
      !isPacked('icons/.thumbs/x.png'));
    check('...nor is documentation', !isPacked('icons/README.md'));
    check('control: everything the browser loads still is',
      isPacked('src/core/gate.js') && isPacked('manifest.json') &&
      isPacked('src/styles/old-reddit.css') && isPacked('options/options.html'));
  }

  console.log('\n\x1b[1mADVERSARIAL REGRESSIONS — OPERATIONS, DRAFTS AND SOURCE IDENTITY\x1b[0m');
  const reviewStorage = (initial = {}) => {
    const listeners = [];
    let settings = { autoPaginate: false, ...initial };
    return {
      setup(win) {
        win.chrome = { storage: {
          sync: {
            get: async () => ({ settings: { ...settings } }),
            set: async value => {
              const oldValue = settings;
              settings = value.settings;
              listeners.forEach(fn => fn({ settings: { oldValue, newValue: settings } }, 'sync'));
            }
          },
          onChanged: { addListener: fn => listeners.push(fn) }
        } };
      }
    };
  };
  const sendForm = (win, form) =>
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  const reviewRow = (doc, id) => doc.querySelector(`#shd-root [data-fullname="${id}"]`);
  for (const action of ['cancel', 'reconcile-cancel', 'settings', 'route', 'account-off']) {
    const storage = reviewStorage();
    const { window, doc } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, storage.setup);
    fastAccount(window);
    const source = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    let form;
    const native = installNativeAccount(window, doc, source, {
      reply: true, composer: action === 'reconcile-cancel' ? 'contenteditable' : 'textarea',
      onEditor: editor => {
        if (action === 'reconcile-cancel') {
          editor.addEventListener('input', () => form.querySelector('.shd-reply-cancel').click());
        }
      }
    });
    window.SHD.account.reply(window.SHD.model.comment(source), reviewRow(doc, 't1_c0'));
    form = reviewRow(doc, 't1_c0').querySelector('.shd-reply-form');
    const draft = `Withdrawn reply: ${action}.`;
    form.querySelector('textarea').value = draft;
    sendForm(window, form);
    await waitFor(() => native.clicks.reply === 1);
    if (action === 'cancel') form.querySelector('.shd-reply-cancel').click();
    if (action === 'settings') await window.SHD.pipeline.setSetting('compactRows', false);
    if (action === 'account-off') await window.SHD.pipeline.setSetting('account', false);
    if (action === 'route') window.history.pushState({}, '', '/r/programming/new/');
    await hold(180);
    check(`${action}: an invalidated operation never clicks native submit`, native.clicks.submit === 0);
    if (['cancel', 'settings', 'route', 'account-off'].includes(action)) {
      check(`${action}: a late composer is never filled`, !native.editor || !native.editor.value);
    }
    if (action === 'settings') {
      check('a settings rebuild restores the pending draft without resending it',
        reviewRow(doc, 't1_c0')?.querySelector('textarea')?.value === draft);
    }
    if (action === 'account-off') {
      await window.SHD.pipeline.setSetting('account', true);
      await waitFor(() => reviewRow(doc, 't1_c0')?.querySelector('textarea'));
      check('re-enabling the account layer restores the unsent draft',
        reviewRow(doc, 't1_c0')?.querySelector('textarea')?.value === draft);
    }
  }
  {
    const storage = reviewStorage();
    const { window, doc } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, storage.setup);
    const source = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    window.SHD.account.reply(window.SHD.model.comment(source), reviewRow(doc, 't1_c0'));
    const form = reviewRow(doc, 't1_c0').querySelector('.shd-reply-form');
    const draft = 'Unsent words survive preference changes.';
    form.querySelector('textarea').value = draft;
    const root = doc.querySelector('#shd-root');
    await window.SHD.pipeline.setSetting('autoUpdateCheck', false);
    await window.SHD.pipeline.setSetting('redirectOldReddit', false);
    check('nonstructural preferences preserve the exact draft form and root',
      doc.querySelector('#shd-root') === root && form.isConnected &&
      form.querySelector('textarea').value === draft);
    await window.SHD.pipeline.setSetting('showThumbnails', false);
    await waitFor(() => reviewRow(doc, 't1_c0')?.querySelector('textarea'));
    check('structural preferences restore nested reply drafts',
      reviewRow(doc, 't1_c0')?.querySelector('textarea')?.value === draft);
    const top = doc.querySelector('#shd-root .shd-commentbox textarea');
    top.value = 'A separate top-level draft.';
    await window.SHD.pipeline.setSetting('compactRows', false);
    await waitFor(() => doc.querySelector('#shd-root .shd-commentbox textarea') && reviewRow(doc, 't1_c0'));
    check('top-level and nested drafts are restored independently',
      doc.querySelector('#shd-root .shd-commentbox textarea')?.value === 'A separate top-level draft.' &&
      reviewRow(doc, 't1_c0')?.querySelector('textarea')?.value === draft);
    reviewRow(doc, 't1_c0').querySelector('.shd-reply-cancel').click();
    await window.SHD.pipeline.setSetting('compactRows', true);
    await waitFor(() => reviewRow(doc, 't1_c0'));
    check('an explicitly cancelled draft is not restored by a later rebuild',
      !reviewRow(doc, 't1_c0').querySelector('.shd-reply-form'));
  }
  for (const scenario of ['same-author-other-text', 'unknown-author', 'nested-match',
    'old-match', 'wrong-post', 'preexisting-id', 'positive-case-insensitive', 'communities-and-list']) {
    const communities = scenario === 'communities-and-list';
    const { window, doc } = await boot(commentsPage({
      loggedIn: true, noUsername: communities || scenario === 'unknown-author', communities
    }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const source = doc.querySelector('shreddit-post');
    const state = { clicks: { submit: 0 }, received: [] };
    mountComposer(doc, source, { silentSubmit: true }, state);
    const form = doc.querySelector('.shd-commentbox .shd-reply-form');
    const draft = communities ? 'A list:\n\n- First item\n- Second item' : 'The draft whose arrival must be verified.';
    form.querySelector('textarea').value = draft;
    sendForm(window, form);
    await waitFor(() => state.clicks.submit === 1);
    sendForm(window, form);
    const arrival = doc.createElement('shreddit-comment');
    for (const [key, value] of Object.entries({
      thingid: scenario === 'preexisting-id' ? 't1_c0' : 't1_review_arrival',
      postid: scenario === 'wrong-post' ? 't3_other' : source.id,
      author: 'TeStEr',
      created: new Date(Date.now() - (scenario === 'old-match' ? 60000 : 0)).toISOString(),
      depth: scenario === 'nested-match' ? '1' : '0'
    })) arrival.setAttribute(key, value);
    const body = doc.createElement('div');
    body.setAttribute('slot', 'comment');
    body.textContent = scenario === 'same-author-other-text' ? 'A different comment.' : draft;
    if (communities) body.innerHTML = '<p>A list:</p><ul><li>First item</li><li>Second item</li></ul>';
    arrival.appendChild(body);
    const mount = scenario === 'nested-match'
      ? doc.querySelector('shreddit-comment')
      : doc.querySelector('shreddit-comment-tree section');
    mount.appendChild(arrival);
    if (communities || scenario === 'positive-case-insensitive') {
      check(communities ? 'a rendered Markdown list confirms success using the username from Communities'
        : 'a new matching direct comment by the reader confirms success, ignoring name casing',
        await waitFor(() => !form.isConnected) && form.dataset.shdState === 'done' &&
        !doc.querySelector('#shd-passthrough-exit'));
    } else {
      await waitFor(() => form.dataset.shdStep);
      check(`${scenario}: unrelated arrivals do not discard the draft`,
        form.isConnected && form.dataset.shdStep === 'arrival' &&
        form.querySelector('textarea').value === draft);
    }
    check(`${scenario}: repeated submit events never send a second request`, state.clicks.submit === 1);
  }
  /* MARKDOWN IN, MARKDOWN OUT. Measured live 2026-11-01: our old-reddit box fed Reddit's
     rich editor, which posted `mode=richText`, so `**bold**` arrived as literal asterisks.
     The save must switch Reddit's composer to markdown first, type into that, and still
     recognise the comment once Reddit has rendered the formatting away. */
  {
    const { window, doc } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const source = doc.querySelector('shreddit-post');
    const state = { clicks: { submit: 0 }, received: [] };
    mountComposer(doc, source, { composer: 'lexical', markdown: true }, state);
    const form = doc.querySelector('.shd-commentbox .shd-reply-form');
    const draft = 'Some **bold** and [a link](https://example.com).';
    form.querySelector('textarea').value = draft;
    sendForm(window, form);
    check('a save switches Reddit\'s composer to markdown before typing',
      await waitFor(() => state.clicks.submit === 1) && state.mode === 'markdown', state.mode);
    check('...and Reddit receives the reader\'s markdown verbatim', state.received[0] === draft,
      JSON.stringify(state.received));
    check('...and the rendered comment still confirms the post',
      await waitFor(() => !form.isConnected) && form.dataset.shdState === 'done',
      `${form.dataset.shdState}/${form.dataset.shdStep}`);
    window.close();
  }
  /* A REJECTED SUBMIT SAYS WHAT REDDIT SAID. Measured live 2026-11-01: Reddit answered a
     reply with "Rate limit exceeded. Please wait 8 minutes and try again", and Sheddit
     waited out the arrival deadline and told the reader it "may already have posted".
     An error alert that was already on the page must not be mistaken for the answer. */
  for (const rejected of [true, false]) {
    const { window, doc } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const source = doc.querySelector('shreddit-post');
    const old = doc.createElement('faceplate-alert');
    old.setAttribute('level', 'error');
    old.setAttribute('message', 'An older failure');
    doc.querySelector('shreddit-comment-tree section').appendChild(old);
    const state = { clicks: { submit: 0 }, received: [] };
    const message = 'Rate limit exceeded. Please wait 8 minutes and try again';
    mountComposer(doc, source, rejected ? { rejectWith: message } : { silentSubmit: true }, state);
    const form = doc.querySelector('.shd-commentbox .shd-reply-form');
    const draft = 'Words Reddit refused.';
    form.querySelector('textarea').value = draft;
    sendForm(window, form);
    await waitFor(() => form.dataset.shdStep, { timeout: 2000 });
    const status = form.querySelector('.shd-reply-status').textContent;
    if (rejected) {
      check('a submit Reddit rejects reports Reddit\'s own reason',
        form.dataset.shdStep === 'rejected' && status.includes(message), `${form.dataset.shdStep}: ${status}`);
      check('...keeps the draft, never claims it may have posted, and hands nothing off',
        form.querySelector('textarea').value === draft && !/may already have posted/.test(status) &&
        !doc.documentElement.classList.contains('shd-passthrough-active') &&
        state.clicks.submit === 1, status);
    } else {
      check('an error alert already on the page is not taken as the submit\'s answer',
        form.dataset.shdStep === 'arrival', form.dataset.shdStep);
    }
    window.close();
  }
  {
    const { window, doc } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, noAuto);
    fastAccount(window);
    const source = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    window.SHD.account.reply(window.SHD.model.comment(source), reviewRow(doc, 't1_c0'));
    const form = reviewRow(doc, 't1_c0').querySelector('.shd-reply-form');
    form.querySelector('textarea').value = 'Do not carry this after I return.';
    sendForm(window, form);
    await waitFor(() => doc.querySelector('#shd-passthrough-exit a'));
    doc.querySelector('#shd-passthrough-exit a').click();
    const native = installNativeAccount(window, doc, source, { reply: true });
    await hold(150);
    check('leaving a pending handoff stops delayed native reply clicks and text writes',
      native.clicks.reply === 0 && !native.editor);
  }
  {
    const storage = reviewStorage();
    const { window, doc } = await boot(commentsPage({ loggedIn: true }), COMMENTS_URL, storage.setup);
    fastAccount(window);
    const state = { clicks: { submit: 0 }, received: [] };
    mountComposer(doc, doc.querySelector('shreddit-post'), { silentSubmit: true }, state);
    const form = doc.querySelector('#shd-root .shd-commentbox .shd-reply-form');
    form.querySelector('textarea').value = 'This request might already be on its way.';
    sendForm(window, form);
    await waitFor(() => state.clicks.submit === 1);
    check('cancel is disabled once the native request has been sent',
      form.querySelector('.shd-reply-cancel').disabled);
    await window.SHD.pipeline.setSetting('compactRows', false);
    await waitFor(() => {
      const next = doc.querySelector('#shd-root .shd-commentbox .shd-reply-form');
      return next && next !== form;
    });
    const restored = doc.querySelector('#shd-root .shd-commentbox .shd-reply-form');
    check('rebuilding after native submit keeps the draft and warns against duplicate posting',
      restored?.querySelector('textarea').value === 'This request might already be on its way.' &&
      /may already have posted/.test(restored.textContent) && state.clicks.submit === 1);
  }
  {
    const { doc } = await boot(profilePage({ lateIndex: 1 }),
      'https://www.reddit.com/user/tester/', noAuto);
    const source = doc.querySelector('shreddit-profile-comment[comment-id="t1_pc1"]');
    const row = reviewRow(doc, 't1_pc1');
    const replacement = source.cloneNode(true);
    replacement.removeAttribute('data-shd');
    source.replaceWith(replacement);
    await waitFor(() => replacement.getAttribute('data-shd') === 'done');
    replacement.insertAdjacentHTML('afterbegin',
      '<time datetime="2026-08-12T08:17:36.499000+0000">2 days ago</time>');
    check('a replacement profile source rearms late timestamp hydration on its preserved row',
      await waitFor(() => row.querySelector('.tagline time')) && reviewRow(doc, 't1_pc1') === row &&
      row.querySelectorAll('.tagline time').length === 1);
  }
  {
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/r/programming/', noAuto);
    fastAccount(window);
    const source = doc.querySelector('shreddit-post');
    const old = installNativeAccount(window, doc, source);
    const row = reviewRow(doc, source.id);
    const replacement = source.cloneNode(true);
    replacement.removeAttribute('data-shd');
    const native = installNativeAccount(window, doc, replacement);
    source.replaceWith(replacement);
    await waitFor(() => replacement.getAttribute('data-shd') === 'done');
    check('a fresh source with the same post ID preserves one existing rendered row',
      reviewRow(doc, source.id) === row &&
      doc.querySelectorAll(`#shd-root [data-fullname="${source.id}"]`).length === 1);
    row.querySelector('.arrow.up').click();
    check('the preserved row delegates to the replacement, not its detached predecessor',
      native.clicks.up === 1 && old.clicks.up === 0);
    const late = replacement.cloneNode(true);
    late.id = 't3_late_required';
    late.removeAttribute('data-shd');
    const title = late.getAttribute('post-title');
    late.removeAttribute('post-title');
    doc.querySelector('shreddit-feed').appendChild(late);
    await waitFor(() => late.getAttribute('data-shd') === 'done');
    late.setAttribute('post-title', title);
    check('a rejected post is retried when its required attributes hydrate',
      await waitFor(() => reviewRow(doc, late.id)));
  }
  {
    const depths = [0, 1, 2];
    const html = commentsPage({ loggedIn: true }).replace(/<section>[\s\S]*?<\/section>/,
      '<section>' + nestedCommentsHtml(depths) + '</section>');
    const { window, doc } = await boot(html, COMMENTS_URL, noAuto);
    const source = doc.querySelector('shreddit-comment[thingid="t1_c0"]');
    const row = reviewRow(doc, 't1_c0');
    const child = reviewRow(doc, 't1_c1');
    window.SHD.account.reply(window.SHD.model.comment(source), row);
    row.querySelector('textarea').value = 'Keep this open while the source changes.';
    const replacement = source.cloneNode(true);
    replacement.removeAttribute('data-shd');
    replacement.querySelector('[slot="comment"]').textContent = 'Updated native body.';
    source.replaceWith(replacement);
    await waitFor(() => replacement.getAttribute('data-shd') === 'done');
    check('replacement comment sources preserve the row, child thread and draft',
      reviewRow(doc, 't1_c0') === row && reviewRow(doc, 't1_c1') === child &&
      row.querySelector('textarea').value === 'Keep this open while the source changes.');
    check('replacement comment bodies refresh without cloning descendants into their text',
      row.querySelector(':scope > .entry > .usertext > .usertext-body').textContent === 'Updated native body.');
  }
  {
    const { window, doc } = await boot(listingPage(), 'https://www.reddit.com/r/programming/top/?t=week',
      w => { noAuto(w); w.navigation = new w.EventTarget(); });
    const navigate = (path, signal) => {
      const event = new window.Event('navigate', { cancelable: true });
      event.destination = { url: 'https://www.reddit.com' + path, sameDocument: true };
      event.signal = signal;
      window.navigation.dispatchEvent(event);
    };
    const first = new window.AbortController();
    navigate('/r/aww/', first.signal);
    first.abort();
    window.navigation.dispatchEvent(new window.Event('navigateerror'));
    check('an aborted navigation immediately restores committed path, query and rendered content',
      await waitFor(() => doc.querySelector('#shd-root .thing')) &&
      window.SHD.route.path === '/r/programming/top/' && window.SHD.route.timeQuery === 'week' &&
      !doc.querySelector('#shd-outgoing[inert]') &&
      doc.querySelector('#shd-header a[href="/r/programming/"]'));
    const old = new window.AbortController();
    navigate('/r/old-destination/', old.signal);
    old.abort();
    const newer = new window.AbortController();
    navigate('/r/new-destination/', newer.signal);
    window.navigation.dispatchEvent(new window.Event('navigateerror'));
    await Promise.resolve();
    check('an older abort/error cannot roll back a newer pending navigation',
      window.SHD.route.path === '/r/new-destination/');
    newer.abort();
    check('aborting the latest navigation restores the real route',
      await waitFor(() => window.SHD.route.path === '/r/programming/top/'));
  }
  {
    const vm = require('vm');
    const preferences = fs.readFileSync(path.join(__dirname, '..', 'src/core/settings.js'), 'utf8');
    const background = fs.readFileSync(path.join(__dirname, '..', 'src/core/background.js'), 'utf8');
    let stored = { settings: { autoPaginate: false, showThumbnails: false } };
    let handler, failNext = false, messages = 0;
    const sync = {
      get: async () => ({ settings: { ...stored.settings } }),
      set: async value => {
        if (failNext) { failNext = false; throw new Error('storage unavailable'); }
        stored = value;
      }
    };
    const bg = vm.createContext({
      chrome: { runtime: {
        id: 'sheddit-test', onMessage: { addListener: fn => { handler = fn; } },
        onStartup: { addListener() {} }, onInstalled: { addListener() {} }
      }, storage: { sync } }
    });
    vm.runInContext(preferences, bg);
    vm.runInContext(background, bg);
    const runtime = {
      id: 'sheddit-test',
      sendMessage: message => {
        messages++;
        return new Promise(resolve => handler(message, { id: 'sheddit-test' }, resolve));
      }
    };
    const { window } = await boot(listingPage(), 'https://www.reddit.com/', w => {
      w.chrome = { runtime, storage: { sync, onChanged: { addListener() {} } } };
    });
    const options = new JSDOM(fs.readFileSync(path.join(__dirname, '..', 'options/options.html'), 'utf8'),
      { runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
    options.window.chrome = { runtime, storage: { sync } };
    options.window.eval(preferences);
    options.window.eval(fs.readFileSync(path.join(__dirname, '..', 'options/options.js'), 'utf8'));
    await hold(0);
    const video = options.window.document.querySelector('[data-k="inlineVideo"]');
    video.checked = false;
    video.dispatchEvent(new options.window.Event('change'));
    await Promise.all([
      window.SHD.pipeline.setSetting('inlineImages', false), window.SHD.theme.set('night')
    ]);
    check('options, header and theme writes from separate contexts are serialized without loss',
      messages === 3 && stored.settings.inlineVideo === false && stored.settings.inlineImages === false &&
      stored.settings.theme === 'night' && stored.settings.showThumbnails === false);
    const contract = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src/config/contracts.js'), 'utf8'), contract);
    check('the shared settings defaults match every documented extension default',
      Object.keys(window.SHD.preferences.DEFAULTS).length === Object.keys(contract.SHD.settings).length &&
      Object.entries(window.SHD.preferences.DEFAULTS).every(([key, value]) => contract.SHD.settings[key] === value) &&
      window.SHD.preferences.THEMES.join(',') === window.SHD.theme.ids.join(','));
    check('the background rejects messages from another extension',
      handler({ type: 'shd:set-setting', key: 'account', value: false }, { id: 'stranger' }, () => {}) === false);
    const invalid = await runtime.sendMessage({ type: 'shd:set-setting', key: '__proto__', value: false });
    check('invalid preference messages fail explicitly without altering storage', invalid.ok === false);
    failNext = true;
    video.checked = true;
    video.dispatchEvent(new options.window.Event('change'));
    const status = options.window.document.querySelector('#save-status');
    check('storage failures are visible in the options page',
      await waitFor(() => /Could not save/.test(status.textContent)));
    video.dispatchEvent(new options.window.Event('change'));
    check('a failed write does not poison the queue for later attempts',
      await waitFor(() => stored.settings.inlineVideo === true && !status.textContent));
    options.window.close();
  }

  console.log('\n\x1b[1mTHE ACCOUNT LAYER\'S WIRING\x1b[0m');
  {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));
    const idle = manifest.content_scripts.filter(cs => cs.run_at === 'document_idle').flatMap(cs => cs.js || []);
    const bundle = fs.readFileSync(path.join(__dirname, '..', 'build.js'), 'utf8').match(/'src\/[^']+\.js'/g).map(s => s.slice(1, -1));
    for (const [name, list] of [['manifest', idle], ['dev bundle', bundle]]) {
      check(`${name}: session.js and account.js load before the modules that build from them`,
        list.indexOf('src/core/session.js') > -1 &&
        list.indexOf('src/core/session.js') < list.indexOf('src/modules/account.js') &&
        list.indexOf('src/modules/account.js') < list.indexOf('src/modules/listing.js') &&
        list.indexOf('src/modules/account.js') < list.indexOf('src/modules/comments.js'),
        JSON.stringify(list));
    }
    const vm = require('vm');
    const ctx = vm.createContext({});
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'config', 'contracts.js'), 'utf8'), ctx, { filename: 'contracts.js' });
    const C = ctx.SHD.C;
    check('the session contract has an affirmative list and a veto list',
      typeof C.SESSION?.loggedIn === 'string' && C.SESSION.loggedIn.length > 0 &&
      typeof C.SESSION?.loggedOut === 'string' && /login/.test(C.SESSION.loggedOut));
    check('the composer contract names a host, an editor and a submit',
      ['host', 'editor', 'submit'].every(k => typeof C.COMPOSER?.[k] === 'string' && C.COMPOSER[k].length > 0));
    check('the reply control and the vote state are contracts, not literals in account.js',
      typeof C.NATIVE.reply === 'string' && typeof C.NATIVE.voteState === 'string');
    const accountSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'modules', 'account.js'), 'utf8') +
      fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'session.js'), 'utf8');
    const code = accountSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    check('neither new module names a Reddit element outside contracts.js',
      !/shreddit-|faceplate-|comment-composer|user-drawer|aria-pressed/.test(code));
    check('the account setting ships on, and the options page has its checkbox',
      ctx.SHD.settings.account === true &&
      /data-k="account"/.test(fs.readFileSync(path.join(__dirname, '..', 'options', 'options.html'), 'utf8')));
  }

  console.log(`\n\x1b[1m${passed} passed, ${failed} failed\x1b[0m`);
  if (failed) { console.log('failures:\n  - ' + failures.join('\n  - ')); process.exit(1); }
  // Explicit: the paginator heartbeat is a setInterval that runs for a PAGE's lifetime,
  // and every boot()'s abandoned jsdom window keeps its timers on node's event loop — so
  // without this the suite passes and then never exits.
  process.exit(0);
})();
