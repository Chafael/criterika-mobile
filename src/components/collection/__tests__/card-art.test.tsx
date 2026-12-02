import { render, screen } from '@testing-library/react-native';

import { CardArt } from '@/components/collection/card-art';
import { EconomyError } from '@/data/economy-api';
import * as mediaApi from '@/data/media-api';
import { resetSessionForTests, startSessionForTests } from '@/data/session';
import { liveSession } from '@/test-utils/economy';

const MEDIA = '01900000-0000-7000-8000-0000000000cc';

describe('CardArt', () => {
  let get: jest.SpyInstance;

  beforeEach(() => {
    resetSessionForTests();
    startSessionForTests(liveSession('ana'));
    get = jest
      .spyOn(mediaApi, 'getProtectedMedia')
      .mockResolvedValue({ contentType: 'image/webp', uri: 'data:image/webp;base64,QQ==' });
  });
  afterEach(() => jest.restoreAllMocks());

  it('una carta bloqueada solo muestra el candado y no pide imagen', async () => {
    await render(<CardArt name="Prudencia" mediaId={null} />);
    expect(screen.getByLabelText('Carta bloqueada')).toBeOnTheScreen();
    expect(get).not.toHaveBeenCalled();
  });

  it('una carta obtenida muestra la imagen protegida con su nombre', async () => {
    await render(<CardArt name="Prudencia" mediaId={MEDIA} />);

    const image = await screen.findByLabelText('Imagen de Prudencia');
    expect(image.props.source).toEqual({ uri: 'data:image/webp;base64,QQ==' });
    expect(get).toHaveBeenCalledWith('token-ana', MEDIA, expect.any(AbortSignal));
  });

  it('si la imagen no se puede mostrar queda el marcador neutro', async () => {
    get.mockRejectedValue(new EconomyError('RESOURCE_NOT_FOUND', 404));
    await render(<CardArt name="Prudencia" mediaId={MEDIA} />);

    expect(await screen.findByLabelText('Imagen de Prudencia no disponible')).toBeOnTheScreen();
  });
});
