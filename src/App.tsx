import { useState } from 'react';
import { ComparisonWorkspace } from './components/ComparisonWorkspace';
import { UploadLanding } from './components/UploadLanding';
import { getSampleByKey } from './data/samples';
import { AppScreen, ImageItem, ScaleFactor } from './types';
import { clearImageCacheExcept } from './utils/aiUpscaler';

function getInitialImage(): ImageItem {
  const params = new URLSearchParams(window.location.search);
  const sample = getSampleByKey(params.get('sample'));
  const customName = params.get('name');
  if (customName) {
    return {
      ...sample,
      fileName: customName,
    };
  }
  return sample;
}

function getInitialScale(): ScaleFactor {
  const params = new URLSearchParams(window.location.search);
  return params.get('scale') === '2x' ? '2x' : '4x';
}

export default function App() {
  const [screen, setScreen] = useState<AppScreen>('compare');
  const [activeImage, setActiveImage] = useState<ImageItem>(() => getInitialImage());
  const [scale, setScale] = useState<ScaleFactor>(() => getInitialScale());

  const handleSelectImage = (image: ImageItem) => {
    clearImageCacheExcept(image.id);
    setActiveImage(image);
    setScreen('compare');
  };

  const handleScaleChange = (nextScale: ScaleFactor) => {
    if (nextScale === scale) return;
    setScale(nextScale);
  };

  if (screen === 'upload') {
    return (
      <UploadLanding
        selectedScale={scale}
        activeImageId={activeImage.id}
        onScaleChange={handleScaleChange}
        onSelectImage={handleSelectImage}
        onBackToCompare={() => setScreen('compare')}
      />
    );
  }

  return (
    <ComparisonWorkspace
      image={activeImage}
      scale={scale}
      onScaleChange={handleScaleChange}
      onNewImage={() => setScreen('upload')}
    />
  );
}
