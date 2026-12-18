import { ImageItem, SampleKey } from '../types';

export const BRAND_LOGO_URL =
  'https://lh3.googleusercontent.com/aida/ALJJyrCFjG63K9SbdsEWD-mJh9zyuOriP6JjF3bbK33XTZaXKfMMnIGxMTIyRiLGjGZ6dUzXa6cD9cP5Cmjv3EmNbFUawGL93YuGemYQ51jmDLfQZ7toOLhmFX1nKDzhXRpzAAM8yMbtB3e5lltnhQh2RY6jUCaN7jGUsGQfNF2_k02nVVB-LZRuRoxAswsrYzEbTcvJ8RDcWOGsjmZlTG3eUVTK0vFQtDhweWmGCr0Ei56DkqbXzmXbCX2wDHqO';

export interface SampleDefinition extends ImageItem {
  key: SampleKey;
  label: string;
  category: string;
}

export const SAMPLES: SampleDefinition[] = [
  {
    id: 'sample-portrait',
    key: 'portrait',
    label: 'Archival portrait',
    category: 'Portrait',
    src: 'https://lh3.googleusercontent.com/aida/ALJJyrCnmP0sCEgS9CAEgj7PBUDgnhhYBaqFkSaD5u27c-r34u0pKZmA9pKxAp9N8-2FM52JbFvTy5N_uTz_aZZCUN0-Ob1ccT-dHzgJTbyIuM8wVMriICA98jQtDoOe5UbjEBixQCFC59OmTKH25JB3KEVjBaPNJbe-M3XA8tKiJnU56nVJsB2rat6-I70BR2nZ6nrrZb_xUnpyIDLQgXs-XSRXXzeoFajmjikqusUkl0Ha0Q4F6bcAAuZfBO0',
    fileName: 'archival_portrait_1974.jpg',
    width: 800,
    height: 600,
    isUploaded: false,
  },
  {
    id: 'sample-architecture',
    key: 'architecture',
    label: 'Stone facade study',
    category: 'Architecture',
    src: 'https://lh3.googleusercontent.com/aida/ALJJyrC2_7_wpT8xwSxNwoXb-31yD7VKXns63N45sk90G6p9DIzu5qIx_sa0Qqbc-2pebJkrnpeWaT1Uv680cihTLcWEiM7Qxn-zu1shO0jfuyrXMqpySu4Vet0eJEWY8qjlyga-HjPwEohCeiild-5wy4SwCDTd1OpFcdq8f9Xx1fcfkaq2zQUHiJjRFfuibHSIrGmiOd-KZfkAVJUKSaZ-ZWQrz8DDaUJOs8EcszgYj2-c-c0ssfi6KGK5_BpF_W0',
    fileName: 'stone_facade_study.jpg',
    width: 1024,
    height: 768,
    isUploaded: false,
  },
  {
    id: 'sample-product',
    key: 'product',
    label: 'Rangefinder 35mm',
    category: 'Product',
    src: 'https://lh3.googleusercontent.com/aida/ALJJyrAIBGUv1REXjhJ8Q3Xpv1WsLIghATP6KTDkBbTKbxZ3S8QUC6uLcY8ybHE4hR6CGLvylQRAnO-eS2x6vjlCI1V5Yk4drgD5RVFKzWPmnw_qehAlafVBOPWFyB9c_6s-RsBVGy87-Pgo-bysojQE0HIxEIWcI_MrpoXE9BPkCTY1CgFnAv1-e6nVnnHwb2IQ-osAa_fvMZ4wp0tinY8WTzeRm3jh0dsWY-ptt9Y_83c5RiAVn0EfV20iCQ',
    fileName: 'rangefinder_35mm.jpg',
    width: 900,
    height: 675,
    isUploaded: false,
  },
];

export const DEFAULT_SAMPLE: SampleDefinition = SAMPLES[0];

export function getSampleByKey(key: string | null): SampleDefinition {
  return SAMPLES.find((sample) => sample.key === key) ?? DEFAULT_SAMPLE;
}
