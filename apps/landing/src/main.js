(() => {
  'use strict';

  const THEME_KEY = 'gefinc.ui.theme';
  const root = document.documentElement;

  /* ------------------------------------------------------------------ Tema Dark / Light */
  function getCurrentTheme() {
    return root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function updateThemeToggleUI(theme) {
    const toggles = document.querySelectorAll('[data-theme-toggle]');
    const isLight = theme === 'light';
    const label = isLight ? 'Ativar tema escuro' : 'Ativar tema claro';
    for (const toggle of toggles) {
      toggle.setAttribute('aria-pressed', String(isLight));
      toggle.setAttribute('aria-label', label);
      toggle.setAttribute('title', label);
    }
  }

  function applyTheme(theme, persist) {
    const next = theme === 'light' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);

    const metas = document.querySelectorAll('meta[name="theme-color"]');
    for (const meta of metas) {
      meta.setAttribute('content', next === 'light' ? '#f3f6fb' : '#090d16');
    }

    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        /* armazenamento indisponível */
      }
    }

    updateThemeToggleUI(next);
  }

  /* ------------------------------------------------------------------ Preview Dark / Light no Hero */
  const heroPreviewBtns = document.querySelectorAll('[data-hero-preview]');
  const heroImgDark = document.getElementById('hero-preview-dark');
  const heroImgLight = document.getElementById('hero-preview-light');

  function setHeroPreview(mode) {
    const target = mode === 'light' ? 'light' : 'dark';
    if (heroImgDark && heroImgLight) {
      heroImgDark.hidden = target !== 'dark';
      heroImgLight.hidden = target !== 'light';
    }
    for (const btn of heroPreviewBtns) {
      const active = btn.getAttribute('data-hero-preview') === target;
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  for (const toggle of document.querySelectorAll('[data-theme-toggle]')) {
    toggle.addEventListener('click', () => {
      const next = getCurrentTheme() === 'light' ? 'dark' : 'light';
      applyTheme(next, true);
      setHeroPreview(next);
    });
  }
  updateThemeToggleUI(getCurrentTheme());

  for (const btn of heroPreviewBtns) {
    btn.addEventListener('click', () => {
      setHeroPreview(btn.getAttribute('data-hero-preview'));
    });
  }
  setHeroPreview(getCurrentTheme());

  /* ------------------------------------------------------------------ Menu mobile */
  const menuBtn = document.getElementById('mobile-menu-toggle');
  const mobileMenu = document.getElementById('mobile-menu');

  function setMenuOpen(open) {
    if (!menuBtn || !mobileMenu) return;
    menuBtn.setAttribute('aria-expanded', String(open));
    menuBtn.setAttribute('aria-label', open ? 'Fechar menu de navegação' : 'Abrir menu de navegação');
    mobileMenu.hidden = !open;
  }

  if (menuBtn && mobileMenu) {
    menuBtn.addEventListener('click', () => {
      setMenuOpen(mobileMenu.hidden);
    });

    for (const link of mobileMenu.querySelectorAll('a')) {
      link.addEventListener('click', () => {
        setMenuOpen(false);
      });
    }

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !mobileMenu.hidden) {
        setMenuOpen(false);
        menuBtn.focus();
      }
    });
  }

  /* ------------------------------------------------------------------ Galeria de Telas (Tabs acessíveis) */
  const tabList = document.querySelector('[data-gallery-tablist]');
  if (tabList) {
    const tabs = Array.from(tabList.querySelectorAll('[role="tab"]'));

    function activateTab(tab, focusTab) {
      for (const current of tabs) {
        const selected = current === tab;
        current.setAttribute('aria-selected', String(selected));
        current.setAttribute('tabindex', selected ? '0' : '-1');
        const panelId = current.getAttribute('aria-controls');
        const panel = panelId ? document.getElementById(panelId) : null;
        if (panel) {
          panel.hidden = !selected;
        }
      }
      if (focusTab) {
        tab.focus();
      }
    }

    for (const tab of tabs) {
      tab.addEventListener('click', () => {
        activateTab(tab, false);
      });
    }

    tabList.addEventListener('keydown', (event) => {
      const currentIndex = tabs.indexOf(document.activeElement);
      if (currentIndex === -1) return;

      let nextIndex = currentIndex;
      if (event.key === 'ArrowRight') {
        nextIndex = (currentIndex + 1) % tabs.length;
      } else if (event.key === 'ArrowLeft') {
        nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      } else if (event.key === 'Home') {
        nextIndex = 0;
      } else if (event.key === 'End') {
        nextIndex = tabs.length - 1;
      } else {
        return;
      }

      event.preventDefault();
      activateTab(tabs[nextIndex], true);
    });
  }
})();
