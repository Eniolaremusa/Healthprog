export type Section = {
  id: string;
  heading: string;
  body: string;
  /** The passage has a visualization behind it: it gets a margin marker. */
  visualizes?: boolean;
};

export const paper = {
  title: ['Methotrexate: drug profile and', 'hepatic effects'],
  abstract:
    'Methotrexate (MTX) is a folate antagonist widely used in the treatment of autoimmune disorders and malignancies. Despite its therapeutic efficacy, methotrexate exposure is associated with adverse effects across multiple organ systems, particularly the liver, kidneys and lungs. Prolonged administration may contribute to hepatic fibrosis and cirrhosis, while high-dose exposure can impair renal function. This review examines the pharmacological mechanisms underlying methotrexate-induced toxicity, associated pathological changes and the importance of clinical monitoring.',
  columns: [
    [
      {
        id: 'introduction',
        heading: 'Introduction',
        body: 'In arthritis and psoriasis, methotrexate is taken as a low weekly dose for years. Small per-dose liver effects can therefore add up over time. Although clinically effective, its toxicity varies according to treatment duration, dosage, metabolic clearance and individual susceptibility.',
      },
      {
        id: 'mechanism',
        heading: 'Mechanism of action',
        body: 'Methotrexate inhibits dihydrofolate reductase (DHFR), reducing the availability of tetrahydrofolate required for nucleotide synthesis. At lower doses, increased extracellular adenosine contributes to its anti-inflammatory effects.',
      },
      {
        id: 'pharmacokinetics',
        heading: 'Pharmacokinetics',
        body: 'Oral absorption falls as the dose rises. Most of the drug is cleared by the kidneys, so impaired kidney function raises exposure. Liver cells take up methotrexate through transport proteins, which makes the liver a main site of effect. Low folate status raises toxicity risk.',
      },
    ],
    [
      {
        id: 'hepatic',
        heading: 'Hepatic injury',
        visualizes: true,
        body: 'Long-term methotrexate exposure has been associated with elevated enzymes, fatty changes and chronic liver injury. Persistent hepatic injury may result in progressive collagen deposition, fibrous scarring and disruption of normal liver architecture, potentially culminating in cirrhosis.',
      },
      {
        id: 'renal',
        heading: 'Renal injury',
        visualizes: true,
        body: 'Methotrexate is primarily eliminated through renal excretion. At high concentrations, precipitation within renal tubules may cause tubular obstruction and acute kidney injury. Impaired clearance can subsequently increase systemic toxicity.',
      },
      {
        id: 'conclusion',
        heading: 'Conclusion',
        body: 'Methotrexate-induced toxicity involves multiple pathological mechanisms. Understanding the relationship between drug exposure and organ injury is essential for identifying complications and reducing the risk of irreversible tissue damage.',
      },
    ],
  ] satisfies Section[][],
};
