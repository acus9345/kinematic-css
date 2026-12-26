import { AnomalyCode, CssPatchSuggestion, RawDomNode } from '../types/physics';

export interface PatchContext {
  axis?: 'horizontal' | 'vertical' | 'both' | 'none';
  basisMain?: number;
  trappedChildSelector?: string;
  trapReason?: string;
  occluderZ?: number;
  rootCause?: string;
  parentSelector?: string;
}

/**
 * Generates an actionable, minimal CSS declaration patch for each detected layout anomaly.
 */
export function synthesizePatch(
  code: AnomalyCode,
  anomalyId: string,
  targetNode: RawDomNode,
  context: PatchContext
): CssPatchSuggestion {
  switch (code) {
    case 'FLEX-STARVE': {
      const isVertical = context.axis === 'vertical';
      const prop = isVertical ? 'min-height' : 'min-width';
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Release implicit minimum lock on "${targetNode.selector}" via ${prop}: 0`,
        declarationsToAdd: {
          [prop]: '0',
          'overflow-x': 'hidden',
          'text-overflow': 'ellipsis'
        },
        expectedStressDelta: -55
      };
    }

    case 'FLEX-CRUSH': {
      const isVertical = context.axis === 'vertical';
      const minProp = isVertical ? 'min-height' : 'min-width';
      const safeFloor = Math.max(48, Math.round((context.basisMain || 120) * 0.65));
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Protect "${targetNode.selector}" from excessive compression with flex-shrink: 0 or ${minProp}: ${safeFloor}px`,
        declarationsToAdd: {
          'flex-shrink': '0',
          [minProp]: `${safeFloor}px`
        },
        expectedStressDelta: -35
      };
    }

    case 'FLEX-OVERSTRETCH': {
      const maxProp = context.axis === 'vertical' ? 'max-height' : 'max-width';
      const cap = Math.max(240, Math.round((context.basisMain || 160) * 2.2));
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Bound tensile elongation on "${targetNode.selector}" with ${maxProp}: ${cap}px`,
        declarationsToAdd: {
          [maxProp]: `${cap}px`
        },
        expectedStressDelta: -25
      };
    }

    case 'GRID-TRACK-BLOWOUT': {
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Allow grid item "${targetNode.selector}" to shrink below min-content via min-width: 0`,
        declarationsToAdd: {
          'min-width': '0',
          'max-width': '100%'
        },
        expectedStressDelta: -70
      };
    }

    case 'OVF-BLEED-X': {
      if (targetNode.style.whiteSpace === 'nowrap') {
        return {
          anomalyId,
          targetNodeId: targetNode.id,
          targetSelector: targetNode.selector,
          summary: `Contain nowrap text run on "${targetNode.selector}" using min-width: 0 and overflow: hidden`,
          declarationsToAdd: {
            'min-width': '0',
            'max-width': '100%',
            'overflow-x': 'hidden',
            'text-overflow': 'ellipsis'
          },
          expectedStressDelta: -60
        };
      }
      if (targetNode.style.boxSizing === 'content-box' && targetNode.style.width === '100%') {
        return {
          anomalyId,
          targetNodeId: targetNode.id,
          targetSelector: targetNode.selector,
          summary: `Switch "${targetNode.selector}" to box-sizing: border-box so padding/border stay inside 100% width`,
          declarationsToAdd: {
            'box-sizing': 'border-box',
            'max-width': '100%'
          },
          expectedStressDelta: -65
        };
      }
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Clamp horizontal geometry of "${targetNode.selector}" to container bounds via max-width: 100% and box-sizing: border-box`,
        declarationsToAdd: {
          'max-width': '100%',
          'min-width': '0',
          'box-sizing': 'border-box'
        },
        expectedStressDelta: -60
      };
    }

    case 'OVF-BLEED-Y': {
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Allow vertical scroll or fluid height expansion on container for "${targetNode.selector}"`,
        declarationsToAdd: {
          'max-height': '100%',
          'overflow-y': 'auto'
        },
        expectedStressDelta: -30
      };
    }

    case 'VIEWPORT-100VW': {
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Replace width: 100vw with width: 100% on "${targetNode.selector}" to exclude vertical scrollbar track`,
        declarationsToAdd: {
          width: '100%',
          'max-width': '100%'
        },
        expectedStressDelta: -45
      };
    }

    case 'Z-INDEX-TRAP': {
      const removals: string[] = [];
      const additions: Record<string, string> = {};
      const reason = context.trapReason || '';
      // The reason lists each trigger as "property:value", so reset exactly those properties.
      const resets: Record<string, string> = {
        transform: 'none',
        opacity: '1',
        filter: 'none',
        'backdrop-filter': 'none',
        perspective: 'none',
        isolation: 'auto',
        contain: 'none',
        'will-change': 'auto'
      };
      for (const [prop, initial] of Object.entries(resets)) {
        if (new RegExp(`(?:^|, )${prop}:`).test(reason)) {
          additions[prop] = initial;
          removals.push(prop);
        }
      }
      if (Object.keys(additions).length === 0) {
        additions['z-index'] = '100';
      }
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Unseal accidental stacking context on "${targetNode.selector}" (${reason}) so "${context.trappedChildSelector || 'child'}" can elevate`,
        declarationsToAdd: additions,
        declarationsToRemove: removals,
        expectedStressDelta: -50
      };
    }

    case 'Z-INDEX-INERT': {
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Add position: relative to "${targetNode.selector}" to activate its declared z-index`,
        declarationsToAdd: {
          position: 'relative'
        },
        expectedStressDelta: -20
      };
    }

    case 'Z-OCCLUSION': {
      const targetZ = (context.occluderZ ?? 10) + 1;
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Elevate interactive control "${targetNode.selector}" above occluding layer with position: relative; z-index: ${targetZ}`,
        declarationsToAdd: {
          position: targetNode.style.position === 'static' ? 'relative' : targetNode.style.position,
          'z-index': String(targetZ)
        },
        expectedStressDelta: -30
      };
    }

    case 'SUBPX-DRIFT': {
      return {
        anomalyId,
        targetNodeId: targetNode.id,
        targetSelector: targetNode.selector,
        summary: `Align fractional track/column sizing on "${targetNode.selector}" using integer pixel or rounded grid tracks`,
        declarationsToAdd: {
          'box-sizing': 'border-box'
        },
        expectedStressDelta: -10
      };
    }
  }
}
