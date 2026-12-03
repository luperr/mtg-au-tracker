export function ManaText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\{[^}]+\})/g).map((part, index) => {
        if (!/^\{[A-Z0-9/∞]+\}$/.test(part)) return part;
        const symbol = part.slice(1, -1);
        const label = symbol === "T" ? "Tap" : symbol === "Q" ? "Untap" : symbol === "C" ? "Colourless mana" : symbol;
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={index} src={`https://svgs.scryfall.io/card-symbols/${encodeURIComponent(symbol.replaceAll("/", ""))}.svg`}
            alt={`{${symbol}}`} title={label} width={16} height={16} className="mx-px inline-block align-[-2px]" />
        );
      })}
    </>
  );
}
