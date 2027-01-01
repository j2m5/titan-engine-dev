import TitanSection from '@titanui/components/TitanSection'

export default function GalaxyTutorial() {
  return (
    <div className="tutorial-panel">
      <TitanSection title="Tour">
        <ul>
          <li>Press <b>Space</b> to start or pause the 90-second flight. Drag the timeline or use <b>1–7</b> to jump to a view.</li>
        </ul>
      </TitanSection>
      <TitanSection title="Free flight">
        <ul>
          <li>Drag the sky or use the <b>arrow keys</b> to look around. Press <b>Q / E</b> to roll.</li>
          <li>Move with <b>W A S D</b> and use <b>R / F</b> to rise or descend. Scroll to adjust speed and hold <b>Shift</b> to boost.</li>
          <li>Press <b>Esc</b> to return to the last tour position. Click the sky or press <b>H</b> to hide or show the controls.</li>
        </ul>
      </TitanSection>
      <TitanSection title="Scale">
        <ul>
          <li>One kiloparsec (kpc) is 1,000 parsecs (pc). The Sun lies 8.15 kpc from the centre in this model.</li>
          <li>Nearby arm shapes follow astronomical measurements. Distant arms, individual stars, dust and clusters are simulated.</li>
        </ul>
      </TitanSection>
    </div>
  )
}
