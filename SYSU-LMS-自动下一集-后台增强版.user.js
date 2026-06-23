// ==UserScript==
// @name         SYSU LMS 自动下一集后台增强版
// @namespace    https://lms.sysu.edu.cn/
// @version      0.6.0
// @description  自动播放、视频结束自动下一集，并尽量增强后台标签页下的稳定性
// @match        https://lms.sysu.edu.cn/mod/fsresource/view.php*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const CONFIG = {
    autoPlayOnLoad: true,
    autoPlayRetryMs: 1200,
    maxAutoPlayAttempts: 20,
    nextRetryMs: 1000,
    maxNextRetries: 15,
    nextDelayMs: 800,
    healthCheckMs: 5000,
    heartbeatMs: 25000,
    debug: true,
  };

  let state = {
    boundVideo: null,
    hasTriggeredNext: false,
    nextRetryCount: 0,
    autoPlayTimer: null,
    healthTimer: null,
    heartbeatTimer: null,
    lastUrl: location.href,
  };

  function log(...args) {
    if (CONFIG.debug) {
      console.log('[SYSU-AutoNext]', ...args);
    }
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  function getVideo() {
    return document.querySelector('video.vjs-tech, .video-js video, video');
  }

  function getPlayButton() {
    return document.querySelector(
      '.vjs-big-play-button, button.vjs-big-play-button, [title="播放"]'
    );
  }

  function getNextLink() {
    const selectors = [
      '#next-activity-link',
      'a[rel="next"]',
      '.activity-navigation a.btn-link:last-of-type',
      '.activity-navigation .btn-link:last-of-type',
    ];

    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (el && el.href && el.href !== location.href) {
        return el;
      }
    }

    const links = Array.from(document.querySelectorAll('a')).filter(a => {
      const text = (a.textContent || '').trim();
      const href = a.href || '';
      if (!href || href === location.href) return false;

      const looksLikeNextText = /►|下一/.test(text);
      const looksLikeActivity = /\/mod\/(fsresource|page)\/view\.php/.test(href);

      return looksLikeNextText && looksLikeActivity;
    });

    return links[0] || null;
  }

  async function tryPlay(video) {
    if (!video) return false;
    if (!video.paused && !video.ended) return true;

    try {
      await video.play();
      log('video.play() 成功');
      return !video.paused;
    } catch (err) {
      log('video.play() 失败', err && err.name, err && err.message);
    }

    const playButton = getPlayButton();
    if (playButton) {
      try {
        playButton.click();
        await wait(300);
        if (!video.paused) {
          log('点击播放按钮成功');
          return true;
        }
      } catch (err) {
        log('点击播放按钮失败', err);
      }
    }

    return !video.paused;
  }

  function cleanupAutoPlayTimer() {
    if (state.autoPlayTimer) {
      clearInterval(state.autoPlayTimer);
      state.autoPlayTimer = null;
    }
  }

  function startAutoPlay(video) {
    cleanupAutoPlayTimer();

    if (!CONFIG.autoPlayOnLoad || !video) return;

    let attempts = 0;

    state.autoPlayTimer = setInterval(async () => {
      attempts += 1;

      const ok = await tryPlay(video);
      if (ok) {
        cleanupAutoPlayTimer();
        log('自动播放已启动');
        return;
      }

      if (attempts >= CONFIG.maxAutoPlayAttempts) {
        cleanupAutoPlayTimer();
        log('自动播放多次尝试失败，停止重试');
      }
    }, CONFIG.autoPlayRetryMs);
  }

  function jumpToNext(nextLink, reason) {
    if (!nextLink || !nextLink.href) {
      log('jumpToNext 收到空链接', reason);
      return;
    }

    if (state.hasTriggeredNext) return;
    state.hasTriggeredNext = true;

    log('准备跳转下一集:', nextLink.href, '原因:', reason);

    setTimeout(() => {
      location.assign(nextLink.href);
    }, CONFIG.nextDelayMs);
  }

  function tryGoNext(reason) {
    if (state.hasTriggeredNext) return;

    const nextLink = getNextLink();
    if (nextLink) {
      jumpToNext(nextLink, reason);
      return;
    }

    state.nextRetryCount += 1;
    log(`未找到下一集链接，重试 ${state.nextRetryCount}/${CONFIG.maxNextRetries}`);

    if (state.nextRetryCount >= CONFIG.maxNextRetries) {
      log('多次重试后仍未找到下一集链接，停止跳转');
      return;
    }

    setTimeout(() => {
      tryGoNext(reason + '-retry');
    }, CONFIG.nextRetryMs);
  }

  function attachVideoEvents(video) {
    if (!video) return;

    video.addEventListener('ended', () => {
      log('检测到 ended');
      tryGoNext('ended');
    }, { passive: true });

    video.addEventListener('pause', () => {
      log('检测到 pause');
      if (!video.ended && !document.hidden) {
        setTimeout(() => tryPlay(video), 500);
      }
    }, { passive: true });

    video.addEventListener('error', () => {
      log('video error', video.error);
    }, { passive: true });

    video.addEventListener('stalled', () => {
      log('video stalled');
    }, { passive: true });

    video.addEventListener('suspend', () => {
      log('video suspend');
    }, { passive: true });

    video.addEventListener('waiting', () => {
      log('video waiting');
    }, { passive: true });
  }

  function bindVideo(video) {
    if (!video || video === state.boundVideo) return;

    state.boundVideo = video;
    state.hasTriggeredNext = false;
    state.nextRetryCount = 0;

    log('已绑定视频:', video.id || '(无 id)', location.href);

    attachVideoEvents(video);
    startAutoPlay(video);
  }

  function handleUrlChange() {
    if (state.lastUrl !== location.href) {
      log('URL 变化:', state.lastUrl, '=>', location.href);
      state.lastUrl = location.href;
      state.boundVideo = null;
      state.hasTriggeredNext = false;
      state.nextRetryCount = 0;
      init();
    }
  }

  function startHealthCheck() {
    if (state.healthTimer) clearInterval(state.healthTimer);

    state.healthTimer = setInterval(() => {
      handleUrlChange();

      const video = getVideo();
      if (!video) {
        log('健康检查: 未找到 video');
        return;
      }

      if (video !== state.boundVideo) {
        log('健康检查: 发现新 video，重新绑定');
        bindVideo(video);
        return;
      }

      if (video.ended && !state.hasTriggeredNext) {
        log('健康检查: 视频已结束但尚未跳下一集');
        tryGoNext('healthcheck-ended');
        return;
      }

      if (video.paused && !video.ended) {
        log('健康检查: 视频暂停，尝试恢复播放');
        tryPlay(video);
      }
    }, CONFIG.healthCheckMs);
  }

  function startHeartbeat() {
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);

    state.heartbeatTimer = setInterval(() => {
      handleUrlChange();

      const video = getVideo();
      const payload = {
        t: Date.now(),
        href: location.href,
        hidden: document.hidden,
        hasVideo: !!video,
        paused: video ? video.paused : null,
        ended: video ? video.ended : null,
        currentTime: video ? Number(video.currentTime || 0).toFixed(2) : null,
      };

      window.__SYSU_AUTO_NEXT_HEARTBEAT__ = payload;
      log('heartbeat', payload);
    }, CONFIG.heartbeatMs);
  }

  function setupPageLifecycle() {
    document.addEventListener('visibilitychange', () => {
      log('visibilitychange:', document.hidden ? 'hidden' : 'visible');

      const video = getVideo();
      if (video && !document.hidden) {
        setTimeout(() => tryPlay(video), 300);
      }
    });

    window.addEventListener('focus', () => {
      log('window focus');
      const video = getVideo();
      if (video) {
        setTimeout(() => tryPlay(video), 300);
      }
    });

    window.addEventListener('pageshow', () => {
      log('pageshow');
      init();
    });

    window.addEventListener('online', () => {
      log('network online');
      init();
    });
  }

  function init() {
    const video = getVideo();
    if (video) {
      bindVideo(video);
    } else {
      log('当前页面还没找到 video 元素，继续等待');
    }
  }

  init();

  const observer = new MutationObserver(() => {
    handleUrlChange();
    init();
  });

  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  startHealthCheck();
  startHeartbeat();
  setupPageLifecycle();
})();
