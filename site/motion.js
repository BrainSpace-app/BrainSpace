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
      ['saturn', 'Woraus bestehen die Ringe des Saturn hauptsächlich?', 'Aus Wassereis', 'Die Eisstücke reichen von winzigen Körnern bis zu großen Brocken.'],
      ['mars', 'Warum ist der Mars rot?', 'Eisenoxid', 'Rost im feinen Staub färbt die Oberfläche rot.'],
      ['neptune', 'Wie lange dauert ein Jahr auf dem Neptun?', 'Etwa 165 Erdenjahre', 'So lange braucht Neptun für einen Umlauf um die Sonne.']
    ] : [
      ['saturn', 'What are Saturn’s rings mostly made of?', 'Water ice', 'The pieces range from tiny grains to huge chunks.'],
      ['mars', 'What gives Mars its red color?', 'Iron oxide', 'Rust in the fine surface dust gives Mars its color.'],
      ['neptune', 'How long is a year on Neptune?', 'About 165 Earth years', 'That’s how long Neptune takes to orbit the Sun.']
    ]
    const study = deck.querySelector('.study')
    const prompt = study.querySelector('.prompt')
    const action = study.querySelector('.action')
    const again = study.querySelector('.again')
    const count = study.querySelector('.count')
    let queue = [...cards]

    function showQuestion() {
      const [planet, question] = queue[0]
      study.dataset.planet = planet
      count.textContent = german ? `${queue.length} offen` : `${queue.length} left`
      prompt.textContent = question
      action.textContent = german ? 'Antwort zeigen' : 'Show answer'
      again.hidden = true
      study.classList.remove('answered', 'complete')
    }

    function rate(repeat) {
      const current = queue.shift()
      if (repeat) queue.push(current)
      if (queue.length) {
        showQuestion()
      } else {
        study.classList.add('complete')
        count.textContent = `${cards.length} / ${cards.length}`
        prompt.textContent = german ? 'Alle Karten geschafft!' : 'Deck complete!'
        again.hidden = true
        action.textContent = german ? 'Von vorne' : 'Start over'
      }
      action.focus({ preventScroll: true })
    }

    again.addEventListener('click', () => rate(true))
    action.addEventListener('click', () => {
      if (!queue.length) {
        queue = [...cards]
        showQuestion()
      } else if (!again.hidden) {
        rate(false)
      } else {
        const [, , answer, detail] = queue[0]
        const explanation = document.createElement('small')
        explanation.textContent = detail
        prompt.replaceChildren(answer, explanation)
        again.hidden = false
        action.textContent = german ? 'Gewusst' : 'Got it'
        study.classList.add('answered')
      }
    })
    showQuestion()
    deck.hidden = false
  }


  const tour = document.querySelector('.tour')
  if (tour) {
    const panels = [...tour.querySelectorAll('.feature')]
    const controls = document.createElement('div')
    controls.className = 'tour-controls'
    const buttons = panels.map((panel, index) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = panel.querySelector('strong').textContent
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

  markReveal(document.querySelectorAll('.questions > h2, .cta > *, .stage-head, .stage-head + p'), 'fade', 60)
  markReveal(document.querySelectorAll('.about > div:first-child'), 'left')
  markReveal(document.querySelectorAll('.about > div + div'), 'right', 90)
  document.querySelectorAll('.grid').forEach((grid) => {
    markReveal([...grid.children], 'fade', 55)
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

  document.querySelectorAll('.grid > div').forEach((card) => {
    card.addEventListener('pointermove', (event) => {
      const rect = card.getBoundingClientRect()
      card.style.setProperty('--mx', `${event.clientX - rect.left}px`)
      card.style.setProperty('--my', `${event.clientY - rect.top}px`)
    })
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
