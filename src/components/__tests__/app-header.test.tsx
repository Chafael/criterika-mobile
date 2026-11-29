import { render, screen } from '@testing-library/react-native';

import { AppHeader } from '@/components/app-header';

describe('AppHeader', () => {
  const stats = { lives: 3, gems: 450, streakDays: 7, demo: false };

  it('muestra las vidas, las gemas y la racha del jugador', async () => {
    await render(<AppHeader stats={stats} />);

    expect(screen.getByLabelText('3 vidas')).toHaveTextContent('3');
    expect(screen.getByLabelText('450 gemas')).toHaveTextContent('450');
    expect(screen.getByLabelText('Racha de 7 días')).toHaveTextContent('7');
  });

  it('muestra el logo de Criterika', async () => {
    await render(<AppHeader stats={stats} />);

    expect(screen.getByRole('image', { name: 'Criterika' })).toBeOnTheScreen();
  });

  it('en modo demo lo marca en los contadores', async () => {
    await render(<AppHeader stats={{ ...stats, demo: true }} />);

    expect(screen.getByLabelText('Datos de demostración')).toHaveTextContent('Demo');
  });

  it('sin datos del servidor muestra un guion, no un número inventado', async () => {
    await render(<AppHeader stats={{ lives: null, gems: null, streakDays: null, demo: false }} />);

    expect(screen.getByLabelText('Vidas no disponibles')).toHaveTextContent('—');
    expect(screen.getByLabelText('Gemas no disponibles')).toHaveTextContent('—');
    expect(screen.getByLabelText('Racha no disponible')).toHaveTextContent('—');
    expect(screen.queryByLabelText('Datos de demostración')).toBeNull();
  });
});
