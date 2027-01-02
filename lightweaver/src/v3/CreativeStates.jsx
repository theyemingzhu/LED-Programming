import { IconBoard, IconLayout, IconPlay } from '../components/card/CardIcons.jsx';

export function LayoutPrompt({ onOpen, hiddenStrips = false }) {
  const action = <><IconLayout size={16}/>Open Layout</>;
  return <>
    <h2>{hiddenStrips ? 'Show a strip to design a look' : onOpen ? 'Add a strip to preview patterns' : 'Add a strip to design a look'}</h2>
    {onOpen
      ? <button type="button" className="btn primary" onClick={onOpen}>{action}</button>
      : <a className="btn primary" href="#screen=layout">{action}</a>}
  </>;
}

export function OutputStatus({ playing, connected }) {
  return <span role="status" className={playing ? 'sh-playing' : undefined}>
    {playing ? <IconPlay size={14}/> : <IconBoard size={14}/>}
    {playing ? 'Playing on the lights' : connected ? 'Card connected' : 'No card connected'}
  </span>;
}
