# Third-party resources

- Three.js — MIT. https://github.com/mrdoob/three.js
- TensorFlow.js, PoseNet and Teachable Machine Pose runtime — Apache-2.0. https://github.com/tensorflow/tfjs, https://github.com/tensorflow/tfjs-models/tree/master/posenet, https://github.com/googlecreativelab/teachablemachine-community
- The supplied Teachable Machine classifier is copied unchanged from the user's `my-pose-model` export and identified as THE SWING V1.0. Its original metadata and file hashes are preserved under `public/models/`.
- The PoseNet MobileNet V1 0.75 / stride 16 checkpoint is downloaded from the official Google-hosted TensorFlow model storage. Source URL and SHA256 hashes are recorded in `public/models/posenet/mobilenet-075-stride16/SOURCE.json`.
- Browser-test still-image fixtures, when present, are cropped versions of the **Baseball Swing Hitting v9** dataset by **pose**, Roboflow Universe, **CC BY 4.0**: https://universe.roboflow.com/pose-szflg/baseball-swing-hitting . License: https://creativecommons.org/licenses/by/4.0/ . The supplied dataset had already been stretched to 640×640; the project supplied target crops are used without additional augmentation. Fixture images test model execution, not classification accuracy or an independent validation score.

The stadium and industrial robot are built from geometry in this project and use no external textures, character models or audio.
