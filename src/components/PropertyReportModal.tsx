import React from 'react';
import type { Property } from '../types/auction';
import { LocationIntelligenceModal } from './LocationIntelligenceModal';

interface PropertyReportModalProps {
  property: Property;
  onClose: () => void;
}

/**
 * Padrão Unificado de Relatório & Inteligência do App:
 * Delega diretamente para o modal Raio-X IA + Avaliação de R$/m² Regional + Relatório Completo PDF
 * garantindo que Ficha 360º, Jornada, Catálogo e Radar IA utilizem o mesmo dossiê completo.
 */
export const PropertyReportModal: React.FC<PropertyReportModalProps> = ({ property, onClose }) => {
  return <LocationIntelligenceModal property={property} onClose={onClose} />;
};
