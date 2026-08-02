from PyInstaller.utils.hooks import collect_submodules, collect_data_files

hiddenimports = collect_submodules('encodings') + collect_submodules('importlib') + collect_submodules('codecs')
datas = collect_data_files('encodings')
