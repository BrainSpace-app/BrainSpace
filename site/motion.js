/* global CSS, window, document, IntersectionObserver, requestAnimationFrame, matchMedia */
(() => {
  const root = document.documentElement
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
  root.classList.add('js')

  const progressBar = document.createElement('div')
  progressBar.className = 'scroll-progress'
  progressBar.setAttribute('aria-hidden', 'true')
  document.body.prepend(progressBar)

  const nativeProgress = CSS.supports('animation-timeline: scroll(root block)')
  const header = document.querySelector('.topbar')
  const starLayers = [...document.querySelectorAll('.sky .stars')]

  let ticking = false
  function updateScroll() {
    ticking = false
    const scrollY = window.scrollY
    if (!nativeProgress) {
      const maxScroll = root.scrollHeight - window.innerHeight
      const progress = maxScroll > 0 ? Math.min(1, Math.max(0, scrollY / maxScroll)) : 0
      progressBar.style.transform = `scaleX(${progress})`
    }

    if (header) {
      header.classList.toggle('is-scrolled', scrollY > 18)
    }

    if (!reducedMotion) {
      for (const layer of starLayers) {
        const rect = layer.parentElement.getBoundingClientRect()
        const offset = Math.max(-40, Math.min(40, rect.top * -0.08))
        layer.style.setProperty('--parallax', `${offset.toFixed(1)}px`)
      }
    }
  }

  function onScroll() {
    if (!ticking) {
      ticking = true
      requestAnimationFrame(updateScroll)
    }
  }
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
  updateScroll()

  const deck = document.querySelector('.deck')
  if (deck) {
    const german = root.lang === 'de'
    const cards = german ? [
      ['saturn', 'Welcher Planet hat die auffälligsten Ringe?', 'Saturn', 'Seine Ringe bestehen vor allem aus Eis.'],
      ['mars', 'Warum ist der Mars rot?', 'Eisenoxid', 'Rost im feinen Staub färbt die Oberfläche rot.'],
      ['neptune', 'Welcher Planet ist am weitesten von der Sonne entfernt?', 'Neptun', 'Ein Umlauf um die Sonne dauert dort etwa 165 Erdenjahre.']
    ] : [
      ['saturn', 'Which planet has the most prominent rings?', 'Saturn', 'Its rings are made mostly of ice.'],
      ['mars', 'What gives Mars its red color?', 'Iron oxide', 'Rust in the fine surface dust gives Mars its color.'],
      ['neptune', 'Which planet is farthest from the Sun?', 'Neptune', 'One orbit takes about 165 Earth years.']
    ]
    const study = deck.querySelector('.study')
    const prompt = study.querySelector('.prompt')
    const action = study.querySelector('.action')
    let index = 0
    let revealed = false
    function showCard() {
      const [planet, question, answer, detail] = cards[index]
      study.dataset.planet = planet
      study.querySelector('.count').textContent = `0${index + 1} / 0${cards.length}`
      prompt.textContent = revealed ? answer : question
      if (revealed) {
        const explanation = document.createElement('small')
        explanation.textContent = detail
        prompt.append(explanation)
      }
      action.textContent = revealed
        ? (german ? 'Nächste Karte →' : 'Next card →')
        : (german ? 'Antwort zeigen' : 'Show answer')
      study.classList.toggle('answered', revealed)
    }
    study.addEventListener('click', () => {
      if (revealed) index = (index + 1) % cards.length
      revealed = !revealed
      showCard()
    })
    showCard()
    deck.hidden = false
  }

  const tour = document.querySelector('.tour')
  if (tour) {
    const panels = [...tour.querySelectorAll('.hero-shot, .feature')]
    const controls = document.createElement('div')
    controls.className = 'tour-controls'
    const buttons = panels.map((panel, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = panel.querySelector('.kicker')?.textContent || (root.lang === 'de' ? 'Übersicht' : 'Overview')
      button.addEventListener('click', () => selectPanel(index))
      controls.append(button)
      return button
    })
    function selectPanel(selected) {
      panels.forEach((panel, index) => {
        panel.hidden = index !== selected
        buttons[index].setAttribute('aria-pressed', String(index === selected))
      })
    }
    panels[0].before(controls)
    selectPanel(0)
    tour.classList.add('interactive')
  }

  // Scroll-triggered reveals
  const revealTargets = []
  function markReveal(elements, mode, staggerMs = 0) {
    elements.forEach((el, index) => {
      if (el.hasAttribute('data-reveal')) return
      el.setAttribute('data-reveal', mode)
      if (staggerMs > 0) {
        el.style.setProperty('--delay', `${Math.min(index * staggerMs, 420)}ms`)
      }
      revealTargets.push(el)
    })
  }

  markReveal(document.querySelectorAll('.tour > h2, .tour > p, .functions > h2, .yours > header, .cta > *, .stage-head, .stage-head + p'), 'fade', 60)
  markReveal(document.querySelectorAll('.ai h2, .ai h2 + p, .ai .note'), 'fade', 70)
  markReveal(document.querySelectorAll('.ticks li'), 'left', 75)
  markReveal(document.querySelectorAll('.about > div:first-child'), 'left')
  markReveal(document.querySelectorAll('.about > div + div'), 'right', 90)
  markReveal(document.querySelectorAll('.yours > .shot'), 'zoom')
  document.querySelectorAll('.grid').forEach((grid) => {
    markReveal([...grid.children], 'fade', 55)
  })
  document.querySelectorAll('.yours .small').forEach((row) => {
    markReveal([...row.children], 'fade', 70)
  })

  if (reducedMotion || !('IntersectionObserver' in window)) {
    revealTargets.forEach((el) => el.classList.add('is-visible'))
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible')
            observer.unobserve(entry.target)
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    )
    revealTargets.forEach((el) => observer.observe(el))
  }

  // Active nav section indicator on scroll
  const navLinks = [...document.querySelectorAll('.nav > a[href^="#"]')]
  if (navLinks.length > 0 && 'IntersectionObserver' in window) {
    const sections = navLinks
      .map((link) => ({ link, section: document.querySelector(link.getAttribute('href')) }))
      .filter((item) => item.section)

    const spy = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          for (const item of sections) {
            item.link.classList.toggle('is-active', item.section === entry.target)
          }
        }
      },
      { rootMargin: '-35% 0px -55% 0px' }
    )
    sections.forEach((item) => spy.observe(item.section))
  }

  // Tactile click ripple for buttons and GitHub pill
  document.addEventListener('pointerdown', (event) => {
    const target = event.target.closest('.btn, .gh')
    if (!target || reducedMotion) return
    const rect = target.getBoundingClientRect()
    const ripple = document.createElement('span')
    ripple.className = 'ripple'
    ripple.style.setProperty('--rx', `${event.clientX - rect.left}px`)
    ripple.style.setProperty('--ry', `${event.clientY - rect.top}px`)
    target.appendChild(ripple)
    ripple.addEventListener('animationend', () => ripple.remove(), { once: true })
  })

  // Cursor spotlight and tactile click pulse on grid cards
  document.querySelectorAll('.grid > div').forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const rect = card.getBoundingClientRect()
      card.style.setProperty('--mx', `${event.clientX - rect.left}px`)
      card.style.setProperty('--my', `${event.clientY - rect.top}px`)
    })
    card.addEventListener('click', (event) => {
      if (event.target.closest('a')) return
      card.classList.remove('is-clicked')
      void card.offsetWidth
      card.classList.add('is-clicked')
    })
    card.addEventListener('animationend', () => card.classList.remove('is-clicked'))
  })

  // Roadmap legend pills scroll smoothly to their stage and highlight it
  const legendItems = [...document.querySelectorAll('.legend > span')]
  const stages = [...document.querySelectorAll('.stage')]
  if (legendItems.length === stages.length && stages.length > 0) {
    legendItems.forEach((pill, index) => {
      pill.setAttribute('role', 'button')
      pill.setAttribute('tabindex', '0')
      const jump = () => {
        const targetStage = stages[index]
        targetStage.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
        targetStage.classList.remove('is-highlighted')
        void targetStage.offsetWidth
        targetStage.classList.add('is-highlighted')
      }
      pill.addEventListener('click', jump)
      pill.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          jump()
        }
      })
    })
  }

  // Click-to-zoom lightbox for screenshots
  const shots = [...document.querySelectorAll('img.shot')]
  if (shots.length > 0) {
    const lightbox = document.createElement('div')
    lightbox.className = 'lightbox'
    lightbox.setAttribute('role', 'dialog')
    lightbox.setAttribute('aria-modal', 'true')
    lightbox.setAttribute('aria-hidden', 'true')

    const closeBtn = document.createElement('button')
    closeBtn.type = 'button'
    closeBtn.className = 'lightbox-close'
    closeBtn.setAttribute('aria-label', document.documentElement.lang === 'de' ? 'Schließen' : 'Close')
    closeBtn.textContent = '×'

    const figure = document.createElement('figure')
    figure.className = 'lightbox-figure'
    const preview = document.createElement('img')
    const caption = document.createElement('figcaption')
    figure.append(preview, caption)
    lightbox.append(closeBtn, figure)
    document.body.appendChild(lightbox)

    let lastFocused = null
    function closeLightbox() {
      lightbox.classList.remove('is-open')
      lightbox.setAttribute('aria-hidden', 'true')
      if (lastFocused) lastFocused.focus()
    }
    function openLightbox(shot) {
      lastFocused = document.activeElement
      preview.src = shot.currentSrc || shot.src
      preview.alt = shot.alt
      caption.textContent = shot.alt
      lightbox.classList.add('is-open')
      lightbox.setAttribute('aria-hidden', 'false')
      closeBtn.focus()
    }

    shots.forEach((shot) => {
      shot.setAttribute('tabindex', '0')
      shot.addEventListener('click', () => openLightbox(shot))
      shot.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          openLightbox(shot)
        }
      })
    })

    closeBtn.addEventListener('click', closeLightbox)
    lightbox.addEventListener('click', (event) => {
      if (event.target === lightbox || event.target === preview) closeLightbox()
    })
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && lightbox.classList.contains('is-open')) closeLightbox()
    })
  }
})()
