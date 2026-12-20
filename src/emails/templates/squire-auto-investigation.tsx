import {
  Badge,
  Button,
  Callout,
  Content,
  EmailFooter,
  EmailLayout,
  HeaderBand,
  Heading,
  LinkFallback,
  Paragraph,
} from '../components';

function outcomeLabel(outcome: 'collected' | 'inconclusive' | 'concluded'): string {
  switch (outcome) {
    case 'collected':
      return 'Evidence collected';
    case 'inconclusive':
      return 'Inconclusive';
    case 'concluded':
      return 'Likely causes';
  }
}

export type SquireAutoInvestigationEmailProps = {
  incidentTitle: string;
  /** "summary", "investigation" or "evidence". */
  depth: string;
  /** What the run reached: `collected` when no AI conclusion exists. */
  outcome: 'collected' | 'inconclusive' | 'concluded';
  /** Why the result is inconclusive, or that a Full investigation fell back to the brief. */
  notes?: string[];
  /** Channel-safe verdict lines: hypothesis titles with confidence, or "inconclusive". */
  verdict: string[];
  /** Metric changes, e.g. "Request errors (Datadog): 20 (+300% vs last week)". */
  signals: string[];
  incidentUrl: string;
  revision?: number;
};

/** The auto-investigation result for people on the rule's email list: titles and numbers, never log text. */
export function SquireAutoInvestigationEmail({
  incidentTitle,
  depth,
  outcome,
  notes = [],
  verdict,
  signals,
  incidentUrl,
  revision = 1,
}: SquireAutoInvestigationEmailProps) {
  const tone = outcome === 'concluded' ? 'elevated' : 'neutral';
  const label = revision > 1 ? `Squire ${depth} (update ${revision - 1})` : `Squire ${depth}`;
  return (
    <EmailLayout
      title={`${label}: ${incidentTitle}`}
      preview={`${label}: ${verdict[0] ?? 'evidence gathered'}`}
      footer={
        <EmailFooter reason="You receive this because an auto-investigation rule lists your address in" />
      }
    >
      <HeaderBand tone={tone} eyebrow="Auto-investigation" title={label} subtitle={incidentTitle} />
      <Content>
        <Badge tone={tone}>{outcomeLabel(outcome)}</Badge>
        <Heading>{incidentTitle}</Heading>
        {verdict.length > 0 && (
          <Callout tone={tone} surface="muted" title="Verdict" preformatted>
            {verdict.join('\n')}
          </Callout>
        )}
        {notes.map(note => (
          <Paragraph key={note} small>
            {note}
          </Paragraph>
        ))}
        {signals.length > 0 && (
          <Callout tone="info" surface="muted" title="Key signals" preformatted>
            {signals.join('\n')}
          </Callout>
        )}
        <Paragraph muted small>
          {outcome !== 'collected' &&
            "Hypotheses are the model's estimate from the evidence, not proof. "}
          Details and the evidence are on the incident, shown according to your access.
        </Paragraph>
        <Button href={incidentUrl} tone={tone}>
          Open the incident
        </Button>
        <LinkFallback href={incidentUrl} />
      </Content>
    </EmailLayout>
  );
}

SquireAutoInvestigationEmail.PreviewProps = {
  incidentTitle: 'Checkout 500s',
  depth: 'investigation',
  outcome: 'concluded',
  verdict: ['1. Release 42 broke payment calls — confidence 75%'],
  signals: ['Request errors (Datadog): 20 (+300% vs last week)'],
  incidentUrl: 'https://opsknight.example/incidents/inc_123',
  revision: 1,
} satisfies SquireAutoInvestigationEmailProps;

export default SquireAutoInvestigationEmail;
