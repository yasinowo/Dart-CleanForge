import { FeatureGenerationPlan, FeatureGeneratorOptions, generateOpenApiFeature } from '../openapi/feature_generator';
import { OpenApiDocument, OpenApiOperationSummary } from '../openapi/openapi';

export interface OpenApiFeatureTemplate {
  id: string;
  label: string;
  description: string;
  generate(
    document: OpenApiDocument,
    operations: OpenApiOperationSummary[],
    options: FeatureGeneratorOptions,
  ): FeatureGenerationPlan;
}

const templates: OpenApiFeatureTemplate[] = [
  {
    id: 'clean-architecture-reference',
    label: 'Clean Architecture — Project Reference',
    description: 'Generates DataSource, Model, Entity, Repository, UseCase, Params and Binding files in the supplied project structure.',
    generate: generateOpenApiFeature,
  },
];

/** Central registry: new project layouts can be added without changing the selection/generation flow. */
export function getOpenApiFeatureTemplates(): OpenApiFeatureTemplate[] {
  return [...templates];
}

/** Extension point for additional template packs contributed by future modules. */
export function registerOpenApiFeatureTemplate(template: OpenApiFeatureTemplate): void {
  const existingIndex = templates.findIndex((item) => item.id === template.id);
  if (existingIndex >= 0) templates[existingIndex] = template;
  else templates.push(template);
}
