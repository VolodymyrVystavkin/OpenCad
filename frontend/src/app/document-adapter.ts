import type { PartDocument } from './document';
import { profilesDxf } from './dxf';
import type { CadDocument, Feature } from './model';
import { previewMesh } from './preview';

// Resolve on demand. Keep the dependency-bearing recipe with its transient projection.
export function resolveRecipes(part: PartDocument) {
  const sketches = new Map(
    part.data.sketches.map((s) => [
      s.id,
      {
        origin: s.origin,
        entities: new Map(s.entities.map((e) => [e.id, e])),
      },
    ]),
  );
  return part.data.features.map((recipe) => {
    const sketch = sketches.get(recipe.sketchId);
    const entity = sketch?.entities.get(recipe.entityId);
    if (!sketch || !entity) throw new Error(recipe.id + ': unresolved sketch profile');
    const [x, y] = sketch.origin;
    const feature: Feature = {
      ...structuredClone(entity),
      id: recipe.id,
      name: recipe.name,
      operation: recipe.operation,
      x,
      y,
      z: recipe.startZ,
      height: recipe.height,
      hidden: recipe.suppressed,
      copies: structuredClone(recipe.copies),
    };
    return { recipe, feature };
  });
}

export function kernelInput(part: PartDocument): CadDocument {
  return {
    name: part.name,
    material: part.data.material,
    features: resolveRecipes(part).map((r) => r.feature),
  };
}

export function previewPart(part: PartDocument) {
  return previewMesh(kernelInput(part));
}

export function partDxf(part: PartDocument) {
  return profilesDxf(kernelInput(part));
}
