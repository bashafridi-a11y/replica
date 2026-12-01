# Builds tests/fixtures/tiny-marian/: a model with the inputs, outputs and files of an Opus-MT (Marian) ONNX export,
# which "translates" word by word with a fixed table, so tests can run the whole translation path without the
# real ~100 MB model. Run: python3 scripts/fixtures/tiny-marian.py
import json, os, sys
import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

out = os.path.join(os.path.dirname(__file__), '..', '..', 'tests', 'fixtures', 'tiny-marian')
os.makedirs(os.path.join(out, 'onnx'), exist_ok=True)
vocab = ['<pad>', '</s>', '<unk>', 'hello', 'world', 'friends', 'hola', 'mundo', 'amigos']
V = len(vocab)
to = {'hello': 'hola', 'world': 'mundo', 'friends': 'amigos', '</s>': '</s>'}
table = np.full((V, V), -5.0, dtype=np.float32)
for i, w in enumerate(vocab):
    table[i, vocab.index(to.get(w, '<unk>'))] = 5.0

# encoder: input_ids [1,n] -> last_hidden_state [1,n,V] = the scores of each word's translation
enc = helper.make_graph(
    [helper.make_node('Gather', ['table', 'input_ids'], ['last_hidden_state'], axis=0)],
    'encoder',
    [helper.make_tensor_value_info('input_ids', TensorProto.INT64, [1, 'n']), helper.make_tensor_value_info('attention_mask', TensorProto.INT64, [1, 'n'])],
    [helper.make_tensor_value_info('last_hidden_state', TensorProto.FLOAT, [1, 'n', V])],
    [numpy_helper.from_array(table, 'table')],
)
# decoder: at step m (m tokens so far, incl. the start token) score the m-th source word's translation
dec = helper.make_graph(
    [
        helper.make_node('Shape', ['input_ids'], ['shape']),
        helper.make_node('Gather', ['shape', 'one'], ['m'], axis=0),  # scalar m
        helper.make_node('Range', ['zero', 'm', 'step'], ['positions']),
        helper.make_node('Gather', ['encoder_hidden_states', 'positions'], ['logits'], axis=1),
    ],
    'decoder',
    [helper.make_tensor_value_info('input_ids', TensorProto.INT64, [1, 'm']), helper.make_tensor_value_info('encoder_hidden_states', TensorProto.FLOAT, [1, 'n', V]), helper.make_tensor_value_info('encoder_attention_mask', TensorProto.INT64, [1, 'n'])],
    [helper.make_tensor_value_info('logits', TensorProto.FLOAT, [1, 'm', V])],
    [numpy_helper.from_array(np.array(1, dtype=np.int64), 'one'), numpy_helper.from_array(np.array(0, dtype=np.int64), 'zero'), numpy_helper.from_array(np.array(1, dtype=np.int64), 'step')],
)
for g, name in [(enc, 'encoder_model_quantized.onnx'), (dec, 'decoder_model_quantized.onnx')]:
    m = helper.make_model(g, opset_imports=[helper.make_opsetid('', 14)])
    m.ir_version = 8
    onnx.checker.check_model(m)
    onnx.save(m, os.path.join(out, 'onnx', name))

tokenizer = {
    'version': '1.0',
    'truncation': None,
    'padding': None,
    'added_tokens': [{'id': i, 'content': t, 'single_word': False, 'lstrip': False, 'rstrip': False, 'normalized': False, 'special': True} for i, t in enumerate(vocab[:3])],
    'normalizer': {'type': 'Lowercase'},
    'pre_tokenizer': {'type': 'WhitespaceSplit'},
    'post_processor': {
        'type': 'TemplateProcessing',
        'single': [{'Sequence': {'id': 'A', 'type_id': 0}}, {'SpecialToken': {'id': '</s>', 'type_id': 0}}],
        'pair': [{'Sequence': {'id': 'A', 'type_id': 0}}, {'SpecialToken': {'id': '</s>', 'type_id': 0}}],
        'special_tokens': {'</s>': {'id': '</s>', 'ids': [1], 'tokens': ['</s>']}},
    },
    'decoder': {'type': 'WordPiece', 'prefix': '##', 'cleanup': True},
    'model': {'type': 'WordLevel', 'vocab': {t: i for i, t in enumerate(vocab)}, 'unk_token': '<unk>'},
}
json.dump(tokenizer, open(os.path.join(out, 'tokenizer.json'), 'w'), indent=1)
json.dump({'eos_token': '</s>', 'pad_token': '<pad>', 'unk_token': '<unk>', 'model_max_length': 512}, open(os.path.join(out, 'tokenizer_config.json'), 'w'), indent=1)
json.dump({'model_type': 'marian', 'decoder_start_token_id': 0, 'eos_token_id': 1, 'pad_token_id': 0, 'vocab_size': V}, open(os.path.join(out, 'config.json'), 'w'), indent=1)
print('wrote', out)
