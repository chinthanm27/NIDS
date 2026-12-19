'use client';
import { AnimatePresence, motion, useScroll, useTransform } from 'framer-motion';
import gsap from 'gsap';
import { ArrowRight, Boxes, BrainCircuit, Globe2, Network, Radar, ShieldCheck } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { MagneticButton, Wordmark } from '@/components/brand';
import { useGraphicsTier, useReducedMotion } from '@/lib/hooks';

const OrbGlobe = dynamic(() => import('@/three/OrbGlobe'), { ssr: false, loading: () => <GlobeFallback /> });

function GlobeFallback() {
  return (
    <div className="absolute inset-0 grid place-items-center" aria-hidden>
      <div className="relative aspect-square w-[min(70vw,620px)] rounded-full border border-accent/10"
        style={{ background: 'radial-gradient(circle at 35% 30%, rgb(var(--accent) / .18), transparent 55%), radial-gradient(circle at 70% 75%, rgb(var(--accent2) / .16), transparent 50%)', boxShadow: '0 0 120px -20px rgb(var(--accent) / .35) inset' }}>
        <div className="absolute inset-[18%] rounded-full border border-dashed border-accent/15" />
      </div>
    </div>
  );
}

const HEADLINE = [['See', 'the', 'Invisible.'], ['Secure', 'the', 'Connected.']];

const FEATURES = [
  { icon: Network, title: '3D network digital twin', body: 'A force-directed model of every gateway, server, workstation and IoT device, with live packet flow.' },
  { icon: BrainCircuit, title: 'Explainable detection', body: 'Per-device behavioural baselines. Every alert shows the measured features that triggered it.' },
  { icon: Globe2, title: 'Threat geography', body: 'External communication on a globe, with simulated locations clearly labelled as simulated.' },
  { icon: Radar, title: 'Historical replay', body: 'Scrub back through the session to see how an incident unfolded across the topology.' },
  { icon: Boxes, title: 'SOC workflow', body: 'Investigate, acknowledge, annotate and export incidents from one split-screen workspace.' },
  { icon: ShieldCheck, title: 'Passive by design', body: 'Reads flow records you already own. Nothing probes, scans or touches your hosts.' },
];

export default function Landing() {
  const router = useRouter();
  const tier = useGraphicsTier();
  const reduced = useReducedMotion();
  const [warp, setWarp] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: hero, offset: ['start start', 'end start'] });
  const globeY = useTransform(scrollYProgress, [0, 1], ['0%', '25%']);
  const textY = useTransform(scrollYProgress, [0, 1], ['0%', '-30%']);
  const fade = useTransform(scrollYProgress, [0, 0.8], [1, 0]);

  useEffect(() => {
    router.prefetch('/dashboard');
    router.prefetch('/explorer');
    if (reduced || !heading.current) return;
    const words = heading.current.querySelectorAll('[data-word]');
    const tl = gsap.timeline({ delay: 0.25 });
    tl.fromTo(words, { yPercent: 110, opacity: 0 }, { yPercent: 0, opacity: 1, duration: 1.1, stagger: 0.07, ease: 'expo.out' });
    tl.fromTo('[data-hero-fade]', { y: 16, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8, stagger: 0.1, ease: 'power3.out' }, '-=0.7');
    return () => { tl.kill(); };
  }, [reduced, router]);

  const go = (href: string) => {
    if (reduced) return router.push(href);
    setWarp(true);
    try { sessionStorage.setItem('ns-booted', '1'); } catch { /* ignore */ } // this warp is the entrance; don't play a second one
    setTimeout(() => router.push(href), 1050);
  };

  return (
    <main className="relative bg-bg">
      <header className="fixed inset-x-0 top-0 z-30">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-5 sm:px-8">
          <Link href="/" aria-label="NIDS home"><Wordmark /></Link>
          <nav className="hidden items-center gap-8 text-sm text-muted md:flex">
            <a href="#platform" className="transition hover:text-fg">Platform</a>
            <a href="#principles" className="transition hover:text-fg">Principles</a>
            <Link href="/explorer" className="transition hover:text-fg">Topology</Link>
          </nav>
          <Link href="/login" className="btn-ghost rounded-full px-4">Sign in</Link>
        </div>
      </header>

      <section ref={hero} className="relative h-[100svh] min-h-[640px] overflow-hidden">
        <div className="absolute inset-0 grid-bg opacity-40 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
        <motion.div style={{ y: globeY }} className="absolute inset-0">
          {tier === 'none' ? <GlobeFallback /> : <OrbGlobe tier={tier} warp={warp} reduced={reduced} />}
        </motion.div>
        {/* dims the dots behind the words so they stay readable */}
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse 46% 40% at center, rgb(var(--bg) / .82) 30%, transparent)' }} />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-bg to-transparent" />

        <motion.div style={{ y: textY, opacity: fade }} className="relative z-10 mx-auto flex h-full max-w-7xl flex-col items-center justify-center px-4 text-center sm:px-8">
          <div data-hero-fade className="eyebrow mb-[3vh] flex items-center gap-2">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ok" /> Network Intrusion Detection System
          </div>
          <h1 ref={heading} className="font-display text-[clamp(2.4rem,min(6vw,10vh),5.4rem)] font-medium leading-[0.95] tracking-[-0.035em]">
            {HEADLINE.map((line, li) => (
              <span key={li} className="block">
                {line.map((w, wi) => (
                  <span key={wi} className="mr-[0.22em] inline-block last:mr-0 overflow-hidden pb-[0.08em] align-top">
                    <span data-word className={`inline-block ${li === 1 && wi === 2 ? 'bg-gradient-to-r from-accent to-accent2 bg-clip-text text-transparent' : ''}`}>{w}</span>
                  </span>
                ))}
              </span>
            ))}
          </h1>
          <p data-hero-fade className="mt-[3vh] max-w-md text-lg text-muted">Real-time network intelligence powered by AI.</p>
          <div data-hero-fade className="mt-[4vh] flex flex-wrap justify-center gap-3">
            <MagneticButton onClick={() => go('/dashboard')}>Launch Dashboard <ArrowRight size={16} /></MagneticButton>
            <MagneticButton variant="ghost" onClick={() => go('/explorer')}>Explore Network</MagneticButton>
          </div>
          <div data-hero-fade className="absolute inset-x-0 bottom-[4vh] hidden justify-center gap-10 font-mono text-xs text-muted sm:flex">
            <div><div className="text-fg">Passive</div>flow analysis</div>
            <div><div className="text-fg">Per-device</div>behaviour baselines</div>
            <div><div className="text-fg">Explainable</div>risk scoring</div>
          </div>
        </motion.div>
      </section>

      <section id="platform" className="relative mx-auto max-w-7xl px-4 py-28 sm:px-8">
        <div className="eyebrow mb-4">Platform</div>
        <h2 className="max-w-3xl font-display text-4xl font-medium tracking-tight md:text-5xl">One console for what moves across your network — and why it matters.</h2>
        <div className="mt-14 grid gap-px overflow-hidden rounded-3xl border border-line/10 bg-line/10 md:grid-cols-3">
          {FEATURES.map((f, i) => (
            <motion.div key={f.title} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-80px' }}
              transition={{ duration: 0.6, delay: (i % 3) * 0.08, ease: [0.16, 1, 0.3, 1] }}
              className="group bg-bg p-8 transition-colors duration-300 hover:bg-card/60">
              <f.icon className="text-accent transition-transform duration-300 group-hover:-translate-y-0.5" size={22} aria-hidden />
              <h3 className="mt-6 font-display text-lg">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{f.body}</p>
            </motion.div>
          ))}
        </div>
      </section>

      <section id="principles" className="mx-auto max-w-7xl px-4 pb-32 sm:px-8">
        <div className="grid gap-12 md:grid-cols-[1fr_1.2fr]">
          <div>
            <div className="eyebrow mb-4">Principles</div>
            <h2 className="font-display text-4xl font-medium tracking-tight">Honest by default.</h2>
          </div>
          <ul className="space-y-6 text-muted">
            <li><span className="text-fg">Simulated data is always labelled.</span> The demo runs on synthetic traffic and every view says so.</li>
            <li><span className="text-fg">No invented locations.</span> Live events only get geography when you provide a GeoIP source.</li>
            <li><span className="text-fg">No fabricated model scores.</span> Detection metrics are computed against labelled data, or not shown at all.</li>
            <li><span className="text-fg">Severity never relies on colour alone.</span> Every level carries an icon and a label.</li>
          </ul>
        </div>
        <div className="mt-20 flex flex-col items-start justify-between gap-6 rounded-3xl border border-line/10 bg-card/40 p-10 md:flex-row md:items-center">
          <div className="font-display text-2xl">Open the security operations console.</div>
          <MagneticButton onClick={() => go('/dashboard')}>Launch Dashboard <ArrowRight size={16} /></MagneticButton>
        </div>
      </section>

      <AnimatePresence>
        {warp && (
          <motion.div className="pointer-events-none fixed inset-0 z-50 bg-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            transition={{ duration: 0.45, delay: 0.6, ease: 'easeIn' }} />
        )}
      </AnimatePresence>
    </main>
  );
}
